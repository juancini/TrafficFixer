import plazaEspanaRaw from '../../data/plaza_espana.road.json';
import type { AddRoadOptions, SegmentPatch } from '../../packages/sim-core/editor.ts';
import { importOsmToRoadNetwork, type RawOsmExtract } from '../../packages/sim-core/osmImporter.ts';
import { SimEngine } from '../../packages/sim-core/simEngine.ts';
import {
  packSignalsSnapshot,
  packVehiclesFloat32,
  type PackedSignalSnapshot,
} from '../../packages/sim-core/snapshot.ts';
import type {
  BenchmarkSnapshot,
  NodeControlType,
  RoadNetworkData,
  SignalPlan,
  SimTelemetry,
  Vec2,
} from '../../packages/sim-core/types.ts';

export interface RenderLaneGeometry {
  id: number;
  segmentId: number;
  dir: 1 | -1;
  laneIndex: number;
  role: 'general' | 'bus';
  fromNodeId: number;
  toNodeId: number;
  layer: number;
  isRoundabout: boolean;
  points: Float32Array; // [x0, y0, x1, y1, ...]
}

export interface RenderTurnGeometry {
  id: number;
  nodeId: number;
  fromSegmentId: number;
  fromLaneIndex: number;
  fromLaneId: number;
  toSegmentId: number;
  toLaneIndex: number;
  toLaneId: number;
  enabled: boolean;
  turnKind: string;
  points: Float32Array;
}

export interface GraphSyncPayload {
  network: RoadNetworkData;
  lanes: RenderLaneGeometry[];
  turns: RenderTurnGeometry[];
}

export type WorkerRequest =
  | { type: 'init' }
  | { type: 'set_running'; running: boolean; speedMultiplier: number }
  | { type: 'set_demand'; demandRatePerSec: number }
  | { type: 'reset_sim' }
  | { type: 'restore_baseline' }
  | { type: 'save_baseline' }
  | { type: 'edit_move_node'; nodeId: number; x: number; y: number }
  | { type: 'edit_handles'; segmentId: number; p1: Vec2; p2: Vec2 }
  | {
      type: 'edit_add_road';
      start: { nodeId?: number; pos: Vec2 };
      end: { nodeId?: number; pos: Vec2 };
      opts?: AddRoadOptions;
    }
  | { type: 'edit_split_segment'; segmentId: number; tNorm: number }
  | { type: 'edit_update_segment'; segmentId: number; patch: SegmentPatch }
  | { type: 'edit_node_control'; nodeId: number; control: NodeControlType; signalPlan?: SignalPlan }
  | {
      type: 'edit_toggle_turn';
      nodeId: number;
      fromSegmentId: number;
      fromLaneIndex: number;
      toSegmentId: number;
      toLaneIndex: number;
      enabled: boolean;
    }
  | { type: 'edit_convert_roundabout'; nodeId: number; radiusMeters?: number; ringLanes?: number }
  | { type: 'edit_bulldoze_segment'; segmentId: number }
  | { type: 'edit_bulldoze_node'; nodeId: number }
  | { type: 'run_ab_benchmark'; durationSec?: number };

export type WorkerResponse =
  | { type: 'graph_sync'; payload: GraphSyncPayload }
  | {
      type: 'frame';
      vehicles: Float32Array;
      signals: PackedSignalSnapshot[];
      telemetry: SimTelemetry;
    }
  | {
      type: 'ab_result';
      baseline: BenchmarkSnapshot;
      proposed: BenchmarkSnapshot;
    };

const initialNet = importOsmToRoadNetwork(plazaEspanaRaw as RawOsmExtract);
const engine = new SimEngine(initialNet, {
  demandRatePerSec: 3.4,
  maxVehicles: 420,
});

let running = true;
let speedMultiplier = 1;

function buildGraphSyncPayload(): GraphSyncPayload {
  const lanes: RenderLaneGeometry[] = engine.graph.lanes.map((l) => {
    const pts = new Float32Array(l.samples.length * 2);
    for (let i = 0; i < l.samples.length; i++) {
      pts[i * 2] = l.samples[i].x;
      pts[i * 2 + 1] = l.samples[i].y;
    }
    return {
      id: l.id,
      segmentId: l.segmentId,
      dir: l.dir,
      laneIndex: l.laneIndex,
      role: l.role,
      fromNodeId: l.fromNodeId,
      toNodeId: l.toNodeId,
      layer: l.layer,
      isRoundabout: l.isRoundabout,
      points: pts,
    };
  });

  const turns: RenderTurnGeometry[] = engine.graph.turns.map((t) => {
    const pts = new Float32Array(t.samples.length * 2);
    for (let i = 0; i < t.samples.length; i++) {
      pts[i * 2] = t.samples[i].x;
      pts[i * 2 + 1] = t.samples[i].y;
    }
    return {
      id: t.id,
      nodeId: t.nodeId,
      fromSegmentId: t.fromSegmentId,
      fromLaneIndex: t.fromLaneIndex,
      fromLaneId: t.fromLaneId,
      toSegmentId: t.toSegmentId,
      toLaneIndex: t.toLaneIndex,
      toLaneId: t.toLaneId,
      enabled: t.enabled,
      turnKind: t.turnKind,
      points: pts,
    };
  });

  return {
    network: engine.network,
    lanes,
    turns,
  };
}

function sendGraphSync(): void {
  const payload = buildGraphSyncPayload();
  const msg: WorkerResponse = { type: 'graph_sync', payload };
  self.postMessage(msg);
}

function sendFrame(): void {
  const vehicles = packVehiclesFloat32(engine.vehicles);
  const signals = packSignalsSnapshot(engine.network.nodes, engine.signals);
  const telemetry = engine.getTelemetry();
  const msg: WorkerResponse = { type: 'frame', vehicles, signals, telemetry };
  self.postMessage(msg, { transfer: [vehicles.buffer] });
}

// Warm up 10 seconds so Plaza España starts alive on page load
for (let i = 0; i < 200; i++) engine.step(0.05);

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  switch (req.type) {
    case 'init':
      sendGraphSync();
      sendFrame();
      break;
    case 'set_running':
      running = req.running;
      speedMultiplier = req.speedMultiplier;
      break;
    case 'set_demand':
      engine.config.demandRatePerSec = req.demandRatePerSec;
      break;
    case 'reset_sim':
      engine.resetSimulation();
      sendGraphSync();
      sendFrame();
      break;
    case 'restore_baseline':
      engine.restoreBaselineNetwork();
      sendGraphSync();
      sendFrame();
      break;
    case 'save_baseline':
      engine.saveCurrentAsBaseline();
      break;
    case 'edit_move_node':
      if (engine.editMoveNode(req.nodeId, req.x, req.y)) sendGraphSync();
      break;
    case 'edit_handles':
      if (engine.editSegmentHandles(req.segmentId, req.p1, req.p2)) sendGraphSync();
      break;
    case 'edit_add_road':
      engine.editAddRoad(req.start, req.end, req.opts);
      sendGraphSync();
      break;
    case 'edit_split_segment':
      if (engine.editSplitSegment(req.segmentId, req.tNorm) !== null) sendGraphSync();
      break;
    case 'edit_update_segment':
      if (engine.editUpdateSegment(req.segmentId, req.patch)) sendGraphSync();
      break;
    case 'edit_node_control':
      if (engine.editSetNodeControl(req.nodeId, req.control, req.signalPlan)) sendGraphSync();
      break;
    case 'edit_toggle_turn':
      engine.editToggleTurn(
        req.nodeId,
        req.fromSegmentId,
        req.fromLaneIndex,
        req.toSegmentId,
        req.toLaneIndex,
        req.enabled
      );
      sendGraphSync();
      break;
    case 'edit_convert_roundabout':
      if (engine.editConvertNodeToRoundabout(req.nodeId, req.radiusMeters, req.ringLanes)) {
        sendGraphSync();
      }
      break;
    case 'edit_bulldoze_segment':
      if (engine.editBulldozeSegment(req.segmentId)) sendGraphSync();
      break;
    case 'edit_bulldoze_node':
      if (engine.editBulldozeNode(req.nodeId)) sendGraphSync();
      break;
    case 'run_ab_benchmark': {
      const dur = req.durationSec ?? 120;
      const baseline = SimEngine.runHeadlessBenchmark(
        engine.baselineNetwork,
        'Plaza España (Real OSM)',
        dur,
        engine.config
      );
      const proposed = SimEngine.runHeadlessBenchmark(
        engine.network,
        'Your Redesign',
        dur,
        engine.config
      );
      const res: WorkerResponse = { type: 'ab_result', baseline, proposed };
      self.postMessage(res);
      break;
    }
  }
};

// Fixed-rate simulation tick loop (~30Hz frame broadcast)
const SIM_DT = 0.05;
setInterval(() => {
  if (running) {
    const substeps = Math.max(1, Math.min(10, Math.round(speedMultiplier)));
    for (let i = 0; i < substeps; i++) {
      engine.step(SIM_DT);
    }
  }
  sendFrame();
}, 33);
