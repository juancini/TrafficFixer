import {
  addRoadSegment,
  bulldozeNode,
  bulldozeSegment,
  cloneNetwork,
  convertNodeToRoundabout,
  moveNode,
  setNodeControl,
  setTurnOverride,
  splitSegmentAt,
  updateSegmentConfig,
  updateSegmentHandles,
  type AddRoadOptions,
  type SegmentPatch,
} from './editor.ts';
import { buildCompiledGraph } from './graphBuilder.ts';
import { clamp, createRng, sampleArc } from './math.ts';
import { stepPhysics } from './physics.ts';
import { estimateRouteRemainingCost, findLaneRoute } from './router.ts';
import { SignalControllerMap } from './signals.ts';
import type {
  BenchmarkSnapshot,
  CompiledGraph,
  NodeControlType,
  RoadNetworkData,
  RoadNode,
  SignalPlan,
  SimTelemetry,
  Vec2,
  Vehicle,
  VehicleKind,
} from './types.ts';

export interface SimConfig {
  seed: number;
  demandRatePerSec: number; // vehicles/sec across portals
  maxVehicles: number;
  busShare: number;
  rerouteIntervalSec: number;
  rerouteHysteresisRatio: number; // e.g. 0.78 -> switch only if new route is >= 22% faster
}

const DEFAULT_CONFIG: SimConfig = {
  seed: 20261214,
  demandRatePerSec: 3.2,
  maxVehicles: 420,
  busShare: 0.1,
  rerouteIntervalSec: 4.0,
  rerouteHysteresisRatio: 0.78,
};

export class SimEngine {
  public network: RoadNetworkData;
  public baselineNetwork: RoadNetworkData;
  public graph: CompiledGraph;
  public nodeById = new Map<number, RoadNode>();
  public signals = new SignalControllerMap();
  public vehicles: Vehicle[] = [];
  public config: SimConfig;

  private rng: () => number;
  private nextVehicleId = 1;
  private simTime = 0;
  private spawnAccumulator = 0;
  private rerouteTimer = 0;

  private completedTrips = 0;
  private totalTripTimeSec = 0;
  private totalWaitTimeSec = 0;
  private completionTimestamps: number[] = [];
  private rerouteCount = 0;
  private lastGridlockCount = 0;
  private segmentCongestion: Record<number, number> = {};
  private segmentQueues: Record<number, number> = {};

  private reachablePairs: Array<{ startLaneId: number; destLaneId: number }> = [];

  constructor(initialNetwork: RoadNetworkData, config: Partial<SimConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.baselineNetwork = cloneNetwork(initialNetwork);
    this.network = cloneNetwork(initialNetwork);
    this.rng = createRng(this.config.seed);
    this.graph = buildCompiledGraph(this.network);
    this.rebuildIndexesAndSignals();
  }

  private rebuildIndexesAndSignals(): void {
    this.nodeById.clear();
    for (const n of this.network.nodes) this.nodeById.set(n.id, n);
    this.signals.syncWithNetwork(this.network.nodes);
    this.recomputeOdPairs();
  }

  private recomputeOdPairs(): void {
    this.reachablePairs = [];
    const portals =
      this.graph.portalLaneIds.length > 0
        ? this.graph.portalLaneIds
        : this.graph.lanes.filter((l) => l.outgoingTurnIds.length > 0).map((l) => l.id);
    const sinks =
      this.graph.sinkLaneIds.length > 0
        ? this.graph.sinkLaneIds
        : this.graph.lanes.map((l) => l.id);

    if (portals.length === 0 || sinks.length === 0) return;

    // Pre-sample valid O-D pairs so spawner never wastes A* calls on disconnected components
    const maxSamplePortals = Math.min(portals.length, 36);
    const maxSampleSinks = Math.min(sinks.length, 36);
    const pStep = Math.max(1, Math.floor(portals.length / maxSamplePortals));
    const sStep = Math.max(1, Math.floor(sinks.length / maxSampleSinks));

    for (let i = 0; i < portals.length; i += pStep) {
      const startLaneId = portals[i];
      const startLane = this.graph.laneById.get(startLaneId);
      if (!startLane) continue;
      const startNode = this.nodeById.get(startLane.fromNodeId);

      for (let j = 0; j < sinks.length; j += sStep) {
        const destLaneId = sinks[j];
        if (startLaneId === destLaneId) continue;
        const destLane = this.graph.laneById.get(destLaneId);
        if (!destLane || destLane.segmentId === startLane.segmentId) continue;
        const destNode = this.nodeById.get(destLane.toNodeId);
        if (
          startNode &&
          destNode &&
          Math.hypot(startNode.x - destNode.x, startNode.y - destNode.y) < 110
        ) {
          continue;
        }
        const route = findLaneRoute(this.graph, this.nodeById, startLaneId, destLaneId, 'car');
        if (route && route.laneIds.length >= 2) {
          this.reachablePairs.push({ startLaneId, destLaneId });
        }
      }
    }
  }

  public resetSimulation(seed = this.config.seed): void {
    this.config.seed = seed;
    this.rng = createRng(seed);
    this.vehicles = [];
    this.nextVehicleId = 1;
    this.simTime = 0;
    this.spawnAccumulator = 0;
    this.rerouteTimer = 0;
    this.completedTrips = 0;
    this.totalTripTimeSec = 0;
    this.totalWaitTimeSec = 0;
    this.completionTimestamps = [];
    this.rerouteCount = 0;
    this.lastGridlockCount = 0;
    this.segmentCongestion = {};
    this.segmentQueues = {};
    this.signals.reset();
    this.graph = buildCompiledGraph(this.network);
    this.rebuildIndexesAndSignals();
  }

  public restoreBaselineNetwork(): void {
    this.network = cloneNetwork(this.baselineNetwork);
    this.resetSimulation(this.config.seed);
  }

  public saveCurrentAsBaseline(): void {
    this.baselineNetwork = cloneNetwork(this.network);
  }

  /** Rebuilds compiled graph after an edit while preserving unaffected moving vehicles. */
  public applyEdit(mutator: (net: RoadNetworkData) => boolean | unknown): boolean {
    const beforeVehiclePositions = this.vehicles.map((v) => ({
      v,
      prevSegId: this.graph.laneById.get(v.laneId)?.segmentId,
      prevDir: this.graph.laneById.get(v.laneId)?.dir,
      prevLaneIdx: this.graph.laneById.get(v.laneId)?.laneIndex,
      prevDestSegId: this.graph.laneById.get(v.destLaneId)?.segmentId,
      prevDestDir: this.graph.laneById.get(v.destLaneId)?.dir,
    }));

    const changed = mutator(this.network);
    if (changed === false) return false;

    this.graph = buildCompiledGraph(this.network);
    this.rebuildIndexesAndSignals();

    // Reconcile active vehicles against the newly compiled graph
    const surviving: Vehicle[] = [];
    for (const item of beforeVehiclePositions) {
      const { v, prevSegId, prevDir, prevLaneIdx, prevDestSegId, prevDestDir } = item;
      if (v.onTurn || prevSegId === undefined || prevDir === undefined || prevLaneIdx === undefined) {
        continue;
      }
      const newDirLanes = this.graph.lanesBySegmentDir.get(`${prevSegId}:${prevDir}`);
      if (!newDirLanes || newDirLanes.length === 0) continue;

      const mappedLane = newDirLanes[Math.min(prevLaneIdx, newDirLanes.length - 1)];
      if (v.s >= mappedLane.length) continue;

      // Remap destination lane if destination segment still exists, else pick another reachable sink
      let destLaneId = -1;
      if (prevDestSegId !== undefined && prevDestDir !== undefined) {
        const destLanes = this.graph.lanesBySegmentDir.get(`${prevDestSegId}:${prevDestDir}`);
        if (destLanes && destLanes.length > 0) destLaneId = destLanes[0].id;
      }
      if (destLaneId === -1 && this.graph.sinkLaneIds.length > 0) {
        destLaneId = this.graph.sinkLaneIds[v.id % this.graph.sinkLaneIds.length];
      }
      if (destLaneId === -1) continue;

      const route = findLaneRoute(this.graph, this.nodeById, mappedLane.id, destLaneId, v.kind);
      if (!route) continue;

      v.laneId = mappedLane.id;
      v.destLaneId = destLaneId;
      v.routeLaneIds = route.laneIds;
      v.routeIndex = 0;
      const pt = sampleArc(mappedLane.samples, v.s);
      v.x = pt.x;
      v.y = pt.y;
      v.heading = Math.atan2(pt.ty, pt.tx);
      surviving.push(v);
    }

    this.vehicles = surviving;
    return true;
  }

  public editMoveNode(nodeId: number, x: number, y: number): boolean {
    return this.applyEdit((net) => moveNode(net, nodeId, x, y));
  }

  public editSegmentHandles(segmentId: number, p1: Vec2, p2: Vec2): boolean {
    return this.applyEdit((net) => updateSegmentHandles(net, segmentId, p1, p2));
  }

  public editAddRoad(
    start: { nodeId?: number; pos: Vec2 },
    end: { nodeId?: number; pos: Vec2 },
    opts?: AddRoadOptions
  ): number | null {
    let createdSegId: number | null = null;
    this.applyEdit((net) => {
      const res = addRoadSegment(net, start, end, opts);
      createdSegId = res.segment.id;
      return true;
    });
    return createdSegId;
  }

  public editSplitSegment(segmentId: number, tNorm: number): number | null {
    let newNodeId: number | null = null;
    this.applyEdit((net) => {
      const res = splitSegmentAt(net, segmentId, tNorm);
      if (!res) return false;
      newNodeId = res.newNode.id;
      return true;
    });
    return newNodeId;
  }

  public editUpdateSegment(segmentId: number, patch: SegmentPatch): boolean {
    return this.applyEdit((net) => updateSegmentConfig(net, segmentId, patch));
  }

  public editSetNodeControl(
    nodeId: number,
    control: NodeControlType,
    signalPlan?: SignalPlan
  ): boolean {
    return this.applyEdit((net) => setNodeControl(net, nodeId, control, signalPlan));
  }

  public editToggleTurn(
    nodeId: number,
    fromSegmentId: number,
    fromLaneIndex: number,
    toSegmentId: number,
    toLaneIndex: number,
    enabled: boolean
  ): boolean {
    return this.applyEdit((net) => {
      setTurnOverride(net, nodeId, fromSegmentId, fromLaneIndex, toSegmentId, toLaneIndex, enabled);
      return true;
    });
  }

  public editConvertNodeToRoundabout(nodeId: number, radiusMeters = 20, ringLanes = 2): boolean {
    return this.applyEdit((net) => convertNodeToRoundabout(net, nodeId, radiusMeters, ringLanes));
  }

  public editBulldozeSegment(segmentId: number): boolean {
    return this.applyEdit((net) => bulldozeSegment(net, segmentId));
  }

  public editBulldozeNode(nodeId: number): boolean {
    return this.applyEdit((net) => bulldozeNode(net, nodeId));
  }

  public spawnVehicle(startLaneId: number, destLaneId: number, kind?: VehicleKind): Vehicle | null {
    const lane = this.graph.laneById.get(startLaneId);
    if (!lane || lane.length < 7) return null;

    // Check entry clearance so spawning never overlaps another vehicle
    for (const v of this.vehicles) {
      if (!v.onTurn && v.laneId === startLaneId && v.s < 9.0) {
        return null;
      }
    }

    const chosenKind: VehicleKind = kind ?? (this.rng() < this.config.busShare ? 'bus' : 'car');
    const route = findLaneRoute(this.graph, this.nodeById, startLaneId, destLaneId, chosenKind);
    if (!route || route.laneIds.length === 0) return null;

    const pt = sampleArc(lane.samples, 1.5);
    const vehicle: Vehicle = {
      id: this.nextVehicleId++,
      kind: chosenKind,
      length: chosenKind === 'bus' ? 10.5 : 4.4,
      desiredSpeed:
        chosenKind === 'bus'
          ? clamp(lane.speedLimit * 0.85, 8, 13.5)
          : lane.speedLimit * (0.9 + this.rng() * 0.2),
      maxAccel: chosenKind === 'bus' ? 1.5 : 2.3,
      comfortDecel: chosenKind === 'bus' ? 2.2 : 3.0,
      onTurn: false,
      laneId: startLaneId,
      turnId: -1,
      s: 1.5,
      speed: Math.min(lane.speedLimit * 0.65, 9),
      accel: 0,
      routeLaneIds: route.laneIds,
      routeIndex: 0,
      destLaneId,
      spawnTime: this.simTime,
      waitTime: 0,
      lastRerouteTime: this.simTime,
      laneChangeCooldown: 0,
      visualLatOffset: 0,
      x: pt.x,
      y: pt.y,
      heading: Math.atan2(pt.ty, pt.tx),
    };

    this.vehicles.push(vehicle);
    return vehicle;
  }

  private spawnDemandStep(dt: number): void {
    if (this.vehicles.length >= this.config.maxVehicles || this.reachablePairs.length === 0) {
      return;
    }
    this.spawnAccumulator += dt * this.config.demandRatePerSec;
    let attempts = 0;
    while (this.spawnAccumulator >= 1 && attempts < 6) {
      attempts++;
      this.spawnAccumulator -= 1;
      if (this.vehicles.length >= this.config.maxVehicles) break;
      const pair =
        this.reachablePairs[Math.floor(this.rng() * this.reachablePairs.length)];
      this.spawnVehicle(pair.startLaneId, pair.destLaneId);
    }
  }

  private dynamicRerouteStep(): void {
    // Periodically check a subset of vehicles for significantly faster congestion-aware routes
    for (const v of this.vehicles) {
      if (v.onTurn) continue;
      if (this.simTime - v.lastRerouteTime < this.config.rerouteIntervalSec) continue;
      const curLane = this.graph.laneById.get(v.laneId);
      if (!curLane || curLane.length - v.s < 15) continue;

      v.lastRerouteTime = this.simTime;
      const currentCost = estimateRouteRemainingCost(this.graph, v.routeLaneIds, v.routeIndex);
      if (currentCost < 12) continue;

      const fresh = findLaneRoute(this.graph, this.nodeById, v.laneId, v.destLaneId, v.kind);
      if (
        fresh &&
        fresh.laneIds.length > 0 &&
        fresh.cost < currentCost * this.config.rerouteHysteresisRatio
      ) {
        v.routeLaneIds = fresh.laneIds;
        v.routeIndex = 0;
        this.rerouteCount++;
      }
    }
  }

  public step(dt: number): void {
    const safeDt = clamp(dt, 0.005, 0.1);
    this.simTime += safeDt;

    this.spawnDemandStep(safeDt);

    const phys = stepPhysics(
      safeDt,
      this.simTime,
      this.vehicles,
      this.graph,
      this.nodeById,
      this.signals
    );

    // Step signals with live lane queue counts for actuated mode
    this.signals.step(safeDt, this.network.nodes, this.graph, phys.laneQueueCounts);

    // Remove completed trips & update stats
    if (phys.completedVehicleIds.length > 0) {
      const doneSet = new Set(phys.completedVehicleIds);
      const remaining: Vehicle[] = [];
      for (const v of this.vehicles) {
        if (doneSet.has(v.id)) {
          this.completedTrips++;
          this.totalTripTimeSec += this.simTime - v.spawnTime;
          this.totalWaitTimeSec += v.waitTime;
          this.completionTimestamps.push(this.simTime);
        } else {
          remaining.push(v);
        }
      }
      this.vehicles = remaining;
    }

    // Prune rolling 60s throughput window
    const cutoff = this.simTime - 60;
    while (this.completionTimestamps.length > 0 && this.completionTimestamps[0] < cutoff) {
      this.completionTimestamps.shift();
    }

    this.lastGridlockCount = phys.gridlockedCount;

    // Update segment congestion & queues
    const nextCong: Record<number, number> = {};
    const nextQueues: Record<number, number> = {};
    for (const seg of this.network.segments) {
      const s = phys.segmentSpeedSamples.get(seg.id);
      if (s && s.count > 0) {
        nextCong[seg.id] = s.sumRatio / s.count;
        nextQueues[seg.id] = s.stopped;
      } else {
        nextCong[seg.id] = 1;
        nextQueues[seg.id] = 0;
      }
    }
    this.segmentCongestion = nextCong;
    this.segmentQueues = nextQueues;

    this.rerouteTimer += safeDt;
    if (this.rerouteTimer >= 1.0) {
      this.rerouteTimer = 0;
      this.dynamicRerouteStep();
    }
  }

  public getTelemetry(): SimTelemetry {
    const windowSpan = Math.min(60, Math.max(5, this.simTime));
    return {
      simTime: this.simTime,
      activeVehicles: this.vehicles.length,
      completedTrips: this.completedTrips,
      avgTripTimeSec: this.completedTrips > 0 ? this.totalTripTimeSec / this.completedTrips : 0,
      avgWaitSec: this.completedTrips > 0 ? this.totalWaitTimeSec / this.completedTrips : 0,
      throughputPerMin: (this.completionTimestamps.length / windowSpan) * 60,
      gridlockCount: this.lastGridlockCount,
      rerouteCount: this.rerouteCount,
      segmentCongestion: this.segmentCongestion,
      segmentQueues: this.segmentQueues,
    };
  }

  /**
   * Headless fixed-seed benchmark runner for A/B comparison:
   * runs a temporary isolated SimEngine on the provided network for `durationSec`
   * without disturbing the live simulation.
   */
  public static runHeadlessBenchmark(
    network: RoadNetworkData,
    label: string,
    durationSec = 120,
    config: Partial<SimConfig> = {}
  ): BenchmarkSnapshot {
    const sim = new SimEngine(network, config);
    const dt = 0.1;
    const steps = Math.round(durationSec / dt);
    for (let i = 0; i < steps; i++) {
      sim.step(dt);
    }
    const tel = sim.getTelemetry();
    return {
      id: `${label}-${Date.now()}`,
      label,
      seed: sim.config.seed,
      durationSec,
      completedTrips: tel.completedTrips,
      avgTripTimeSec: tel.avgTripTimeSec,
      avgWaitSec: tel.avgWaitSec,
      throughputPerMin: tel.throughputPerMin,
      activeAtEnd: tel.activeVehicles,
      gridlockCount: tel.gridlockCount,
      timestamp: Date.now(),
    };
  }
}
