import { clamp, sampleArc } from './math.ts';
import type { SignalControllerMap } from './signals.ts';
import type {
  CompiledGraph,
  RoadNode,
  TurnConnection,
  Vehicle,
} from './types.ts';

const IDM_MIN_GAP = 2.0; // s0 (meters)
const IDM_TIME_HEADWAY = 1.35; // T (seconds)
const IDM_DELTA = 4;
const MOBIL_POLITENESS = 0.25;
const MOBIL_SAFE_BRAKING = -4.2; // m/s^2
const MOBIL_THRESHOLD = 0.28; // m/s^2

export interface PhysicsStepOutput {
  completedVehicleIds: number[];
  laneQueueCounts: Map<number, number>;
  gridlockedCount: number;
  segmentSpeedSamples: Map<number, { sumRatio: number; count: number; stopped: number }>;
}

interface OrderedAgent {
  vehicle: Vehicle;
  s: number;
}

/**
 * Intelligent Driver Model longitudinal acceleration.
 * When gap <= 0.1m, applies hard braking to prevent overlap.
 */
export function computeIdmAccel(
  v: number,
  v0: number,
  maxAccel: number,
  comfortDecel: number,
  gap: number,
  leaderSpeed: number
): number {
  const safeV0 = Math.max(1.5, v0);
  const freeTerm = 1 - Math.pow(v / safeV0, IDM_DELTA);
  if (!Number.isFinite(gap)) {
    return clamp(maxAccel * freeTerm, -7.5, maxAccel);
  }
  const effectiveGap = Math.max(0.15, gap);
  const dv = v - leaderSpeed;
  const sStar =
    IDM_MIN_GAP +
    Math.max(0, v * IDM_TIME_HEADWAY + (v * dv) / (2 * Math.sqrt(maxAccel * comfortDecel)));
  const interaction = (sStar / effectiveGap) * (sStar / effectiveGap);
  return clamp(maxAccel * (freeTerm - interaction), -8.0, maxAccel);
}

/** Resolves the next TurnConnection for a vehicle currently at routeIndex on lane `v.laneId`. */
export function resolveNextTurnForVehicle(
  v: Vehicle,
  graph: CompiledGraph
): { turn: TurnConnection; nextRouteIndex: number } | null {
  const curLane = graph.laneById.get(v.laneId);
  if (!curLane) return null;

  // Walk forward in routeLaneIds skipping lateral lane-change steps on the same segment
  let targetIdx = v.routeIndex + 1;
  while (targetIdx < v.routeLaneIds.length) {
    const candidate = graph.laneById.get(v.routeLaneIds[targetIdx]);
    if (!candidate) return null;
    if (candidate.segmentId === curLane.segmentId && candidate.dir === curLane.dir) {
      targetIdx++;
      continue;
    }
    break;
  }

  if (targetIdx >= v.routeLaneIds.length) return null;
  const targetLane = graph.laneById.get(v.routeLaneIds[targetIdx]);
  if (!targetLane) return null;

  // 1) Direct turn from current lane to exact target lane
  for (const tid of curLane.outgoingTurnIds) {
    const t = graph.turnById.get(tid);
    if (t && t.enabled && t.toLaneId === targetLane.id) {
      return { turn: t, nextRouteIndex: targetIdx };
    }
  }

  // 2) Turn from current lane into ANY lane on targetLane's segment+direction
  for (const tid of curLane.outgoingTurnIds) {
    const t = graph.turnById.get(tid);
    if (!t || !t.enabled) continue;
    const toLane = graph.laneById.get(t.toLaneId);
    if (toLane && toLane.segmentId === targetLane.segmentId && toLane.dir === targetLane.dir) {
      return { turn: t, nextRouteIndex: targetIdx };
    }
  }

  return null;
}

export function stepPhysics(
  dt: number,
  simTime: number,
  vehicles: Vehicle[],
  graph: CompiledGraph,
  nodeById: Map<number, RoadNode>,
  signals: SignalControllerMap
): PhysicsStepOutput {
  // Index vehicles on each lane and each turn sorted descending by s (front-most first)
  const laneBuckets = new Map<number, OrderedAgent[]>();
  const turnBuckets = new Map<number, OrderedAgent[]>();

  for (const v of vehicles) {
    if (v.onTurn) {
      let arr = turnBuckets.get(v.turnId);
      if (!arr) {
        arr = [];
        turnBuckets.set(v.turnId, arr);
      }
      arr.push({ vehicle: v, s: v.s });
    } else {
      let arr = laneBuckets.get(v.laneId);
      if (!arr) {
        arr = [];
        laneBuckets.set(v.laneId, arr);
      }
      arr.push({ vehicle: v, s: v.s });
    }
  }

  for (const arr of laneBuckets.values()) arr.sort((a, b) => b.s - a.s);
  for (const arr of turnBuckets.values()) arr.sort((a, b) => b.s - a.s);

  const laneQueueCounts = new Map<number, number>();
  const segmentSpeedSamples = new Map<number, { sumRatio: number; count: number; stopped: number }>();

  // Helper: check if exit lane has space at entry so vehicles don't block the intersection box
  const exitLaneHasSpace = (exitLaneId: number, neededLen: number): boolean => {
    const arr = laneBuckets.get(exitLaneId);
    if (!arr || arr.length === 0) return true;
    const tail = arr[arr.length - 1];
    return tail.s - tail.vehicle.length > neededLen;
  };

  // Helper: evaluate conflict point clearance for a turn
  const hasYieldingConflict = (v: Vehicle, turn: TurnConnection): boolean => {
    const node = nodeById.get(turn.nodeId);
    const isSignalized = node?.control === 'signal';

    for (const cp of turn.conflicts) {
      if (!cp.yieldsToOther) continue;

      // At signalized intersections, turns from green approaches only conflict with opposing left/straight
      const otherTurn = graph.turnById.get(cp.otherTurnId);
      if (!otherTurn) continue;
      if (isSignalized && node) {
        const otherAspect = signals.getApproachAspect(node, otherTurn.fromSegmentId);
        if (otherAspect === 'red') continue;
      }

      // 1) Check vehicles currently on conflicting turn spline
      const otherTurnArr = turnBuckets.get(cp.otherTurnId);
      if (otherTurnArr) {
        for (const item of otherTurnArr) {
          // If the conflicting car hasn't cleared the conflict point yet
          if (item.s < cp.otherS + item.vehicle.length + 2.5) {
            return true;
          }
        }
      }

      // 2) Check approaching vehicles on conflicting incoming lane (e.g. circulating roundabout traffic!)
      const otherInLane = graph.laneById.get(otherTurn.fromLaneId);
      if (otherInLane) {
        const inArr = laneBuckets.get(otherInLane.id);
        if (inArr && inArr.length > 0) {
          const front = inArr[0];
          const distToNode = otherInLane.length - front.s;
          const ttc = distToNode / Math.max(3.0, front.vehicle.speed);
          if (distToNode < 22 && ttc < 2.6) {
            // Only yield if the approaching vehicle isn't stopped at a red light
            if (!isSignalized || (node && signals.getApproachAspect(node, otherInLane.segmentId) === 'green')) {
              // Anti-deadlock release if vehicle has waited > 16s at an unsignalized yield
              if (v.waitTime < 16) return true;
            }
          }
        }
      }
    }
    return false;
  };

  // 1) Evaluate MOBIL lane changes on multi-lane segments
  for (const [laneId, bucket] of laneBuckets) {
    const lane = graph.laneById.get(laneId);
    if (!lane || lane.length < 18) continue;

    for (let idx = 0; idx < bucket.length; idx++) {
      const v = bucket[idx].vehicle;
      if (v.laneChangeCooldown > 0) continue;
      if (v.s < 4 || lane.length - v.s < 6) continue;

      // Check whether current lane actually reaches the planned next segment
      const nextStep = resolveNextTurnForVehicle(v, graph);
      const canReachNextFromHere = nextStep !== null;

      // Determine desired target lane if mandatory lane alignment is needed
      let desiredDir: 'left' | 'right' | null = null;
      if (!canReachNextFromHere && v.routeIndex + 1 < v.routeLaneIds.length) {
        const nextRouteLane = graph.laneById.get(v.routeLaneIds[v.routeIndex + 1]);
        if (nextRouteLane && nextRouteLane.segmentId === lane.segmentId && nextRouteLane.dir === lane.dir) {
          if (nextRouteLane.laneIndex < lane.laneIndex) desiredDir = 'left';
          else if (nextRouteLane.laneIndex > lane.laneIndex) desiredDir = 'right';
        }
      }

      const candidates: Array<{ adjId: number; shiftSign: number }> = [];
      if (lane.leftAdjLaneId !== null) candidates.push({ adjId: lane.leftAdjLaneId, shiftSign: 1 });
      if (lane.rightAdjLaneId !== null) candidates.push({ adjId: lane.rightAdjLaneId, shiftSign: -1 });

      for (const cand of candidates) {
        const targetLane = graph.laneById.get(cand.adjId);
        if (!targetLane) continue;
        if (v.kind === 'car' && targetLane.role === 'bus' && targetLane.id !== v.destLaneId) continue;

        const isMandatory =
          (desiredDir === 'left' && cand.shiftSign === 1) ||
          (desiredDir === 'right' && cand.shiftSign === -1);

        // Compute current leader gap
        const curLeader = idx > 0 ? bucket[idx - 1].vehicle : null;
        const curGap = curLeader ? curLeader.s - curLeader.length - v.s : Infinity;
        const curLeaderSpeed = curLeader ? curLeader.speed : v.desiredSpeed;
        const aCur = computeIdmAccel(
          v.speed,
          Math.min(v.desiredSpeed, lane.speedLimit),
          v.maxAccel,
          v.comfortDecel,
          curGap,
          curLeaderSpeed
        );

        // Find leader & follower in target lane around v.s
        const targetBucket = laneBuckets.get(targetLane.id) ?? [];
        let newLeader: Vehicle | null = null;
        let newFollower: Vehicle | null = null;
        for (let j = 0; j < targetBucket.length; j++) {
          const tv = targetBucket[j].vehicle;
          if (tv.s >= v.s) newLeader = tv;
          else {
            newFollower = tv;
            break;
          }
        }

        const newGap = newLeader ? newLeader.s - newLeader.length - v.s : Infinity;
        if (newGap < v.length * 0.8 + 1.5) continue;

        const followerGap = newFollower ? v.s - v.length - newFollower.s : Infinity;
        if (followerGap < 2.2) continue;

        const aNewSelf = computeIdmAccel(
          v.speed,
          Math.min(v.desiredSpeed, targetLane.speedLimit),
          v.maxAccel,
          v.comfortDecel,
          newGap,
          newLeader ? newLeader.speed : v.desiredSpeed
        );

        // Safety check for new follower
        let aNewFollower = 0;
        let aOldFollowerNew = 0;
        if (newFollower) {
          aNewFollower = computeIdmAccel(
            newFollower.speed,
            Math.min(newFollower.desiredSpeed, targetLane.speedLimit),
            newFollower.maxAccel,
            newFollower.comfortDecel,
            followerGap,
            v.speed
          );
          if (aNewFollower < MOBIL_SAFE_BRAKING) continue;

          const aNewFollowerOld = computeIdmAccel(
            newFollower.speed,
            Math.min(newFollower.desiredSpeed, targetLane.speedLimit),
            newFollower.maxAccel,
            newFollower.comfortDecel,
            newLeader ? newLeader.s - newLeader.length - newFollower.s : Infinity,
            newLeader ? newLeader.speed : newFollower.desiredSpeed
          );
          aOldFollowerNew = aNewFollower - aNewFollowerOld;
        }

        const incentive = aNewSelf - aCur + MOBIL_POLITENESS * aOldFollowerNew;
        const distLeft = lane.length - v.s;
        const mandatoryBias = isMandatory ? clamp((45 - distLeft) * 0.08, 0.4, 3.2) : 0;

        if (incentive + mandatoryBias > MOBIL_THRESHOLD) {
          // Execute lane change
          v.laneId = targetLane.id;
          v.laneChangeCooldown = 2.0;
          v.visualLatOffset += cand.shiftSign * 3.2;
          // Advance routeIndex if we just stepped onto the planned lane
          if (
            v.routeIndex + 1 < v.routeLaneIds.length &&
            v.routeLaneIds[v.routeIndex + 1] === targetLane.id
          ) {
            v.routeIndex++;
          }
          break;
        }
      }
    }
  }

  // Re-bucket lanes after lane changes for accurate longitudinal integration
  laneBuckets.clear();
  for (const v of vehicles) {
    if (!v.onTurn) {
      let arr = laneBuckets.get(v.laneId);
      if (!arr) {
        arr = [];
        laneBuckets.set(v.laneId, arr);
      }
      arr.push({ vehicle: v, s: v.s });
    }
  }
  for (const arr of laneBuckets.values()) arr.sort((a, b) => b.s - a.s);

  // 2) Longitudinal IDM acceleration for vehicles on lanes
  for (const [laneId, bucket] of laneBuckets) {
    const lane = graph.laneById.get(laneId);
    if (!lane) continue;

    const toNode = nodeById.get(lane.toNodeId);
    let queuedOnLane = 0;

    for (let i = 0; i < bucket.length; i++) {
      const v = bucket[i].vehicle;
      const desiredV = Math.min(v.desiredSpeed, lane.speedLimit);

      let gap = Infinity;
      let leaderSpeed = desiredV;

      if (i > 0) {
        const leader = bucket[i - 1].vehicle;
        gap = leader.s - leader.length - v.s;
        leaderSpeed = leader.speed;
      }

      // Check virtual stop line at end of lane (signal / yield / roundabout / box clearance)
      const distToStopBar = lane.length - v.s;
      const isDestination = v.laneId === v.destLaneId && v.routeIndex >= v.routeLaneIds.length - 1;

      if (!isDestination && distToStopBar < 55) {
        let mustStop = false;

        if (toNode?.control === 'signal') {
          const aspect = signals.getApproachAspect(toNode, lane.segmentId);
          if (aspect === 'red') {
            mustStop = true;
          } else if (aspect === 'yellow') {
            // Stop on yellow unless too close to stop comfortably
            const stoppingDist = (v.speed * v.speed) / (2 * v.comfortDecel) + 1.5;
            if (distToStopBar > stoppingDist * 0.75) {
              mustStop = true;
            }
          }
        }

        const nextStep = resolveNextTurnForVehicle(v, graph);
        if (!mustStop && nextStep) {
          // Yield to conflicting traffic (e.g., circulating roundabout traffic or opposing straight)
          if (distToStopBar < 16 && hasYieldingConflict(v, nextStep.turn)) {
            mustStop = true;
          }
          // Don't block the intersection box if exit lane is full (unless circulating inside roundabout)
          if (
            !mustStop &&
            !lane.isRoundabout &&
            distToStopBar < 12 &&
            !exitLaneHasSpace(nextStep.turn.toLaneId, v.length + 1.8)
          ) {
            mustStop = true;
          }
        }

        // Also check the tail of any vehicle currently traversing the outgoing turn
        if (nextStep) {
          const turnArr = turnBuckets.get(nextStep.turn.id);
          if (turnArr && turnArr.length > 0) {
            const tailOnTurn = turnArr[turnArr.length - 1].vehicle;
            const gapToTurnTail = distToStopBar + tailOnTurn.s - tailOnTurn.length;
            if (gapToTurnTail < gap) {
              gap = gapToTurnTail;
              leaderSpeed = tailOnTurn.speed;
            }
          }
        }

        if (mustStop && distToStopBar < gap) {
          gap = Math.max(0.15, distToStopBar - 0.8);
          leaderSpeed = 0;
        }
      }

      v.accel = computeIdmAccel(v.speed, desiredV, v.maxAccel, v.comfortDecel, gap, leaderSpeed);
      if (v.speed < 0.8) queuedOnLane++;
    }

    laneQueueCounts.set(laneId, queuedOnLane);
  }

  // 3) Longitudinal IDM acceleration for vehicles inside intersection turn splines
  for (const [turnId, bucket] of turnBuckets) {
    const turn = graph.turnById.get(turnId);
    if (!turn) continue;
    const toLane = graph.laneById.get(turn.toLaneId);
    const turnSpeedLimit = Math.min(toLane?.speedLimit ?? 11, turn.turnKind === 'straight' ? 14 : 9.5);

    for (let i = 0; i < bucket.length; i++) {
      const v = bucket[i].vehicle;
      const desiredV = Math.min(v.desiredSpeed, turnSpeedLimit);
      let gap = Infinity;
      let leaderSpeed = desiredV;

      if (i > 0) {
        const leader = bucket[i - 1].vehicle;
        gap = leader.s - leader.length - v.s;
        leaderSpeed = leader.speed;
      } else if (toLane) {
        const exitArr = laneBuckets.get(toLane.id);
        if (exitArr && exitArr.length > 0) {
          const tail = exitArr[exitArr.length - 1].vehicle;
          gap = turn.length - v.s + tail.s - tail.length;
          leaderSpeed = tail.speed;
        }
      }

      // Check internal conflict ahead on the turn spline
      for (const cp of turn.conflicts) {
        if (cp.yieldsToOther && cp.myS > v.s && cp.myS - v.s < 10) {
          const otherArr = turnBuckets.get(cp.otherTurnId);
          if (otherArr?.some((o) => o.s < cp.otherS + o.vehicle.length + 2.0)) {
            const cGap = Math.max(0.2, cp.myS - v.s - 2.0);
            if (cGap < gap) {
              gap = cGap;
              leaderSpeed = 0;
            }
          }
        }
      }

      v.accel = computeIdmAccel(v.speed, desiredV, v.maxAccel, v.comfortDecel, gap, leaderSpeed);
    }
  }

  // 4) Integrate motion, transition across lanes <-> turns, and compute telemetry
  const completedVehicleIds: number[] = [];
  let gridlockedCount = 0;

  for (const v of vehicles) {
    v.speed = Math.max(0, v.speed + v.accel * dt);
    const ds = v.speed * dt + 0.5 * v.accel * dt * dt;
    v.s += Math.max(0, ds);

    if (v.laneChangeCooldown > 0) v.laneChangeCooldown = Math.max(0, v.laneChangeCooldown - dt);
    if (Math.abs(v.visualLatOffset) > 0.01) {
      v.visualLatOffset *= Math.exp(-5.5 * dt);
    } else {
      v.visualLatOffset = 0;
    }

    if (v.speed < 0.6) {
      v.waitTime += dt;
      if (v.waitTime > 45) gridlockedCount++;
    } else if (v.speed > 2.5) {
      v.waitTime = Math.max(0, v.waitTime - dt * 0.25);
    }

    if (v.onTurn) {
      const turn = graph.turnById.get(v.turnId);
      if (!turn) {
        completedVehicleIds.push(v.id);
        continue;
      }
      if (v.s >= turn.length) {
        const overflow = v.s - turn.length;
        const nextLane = graph.laneById.get(turn.toLaneId);
        if (!nextLane) {
          completedVehicleIds.push(v.id);
          continue;
        }
        v.onTurn = false;
        v.laneId = nextLane.id;
        v.turnId = -1;
        v.s = Math.min(overflow, nextLane.length * 0.4);
      }
    } else {
      const lane = graph.laneById.get(v.laneId);
      if (!lane) {
        completedVehicleIds.push(v.id);
        continue;
      }

      // Record segment congestion sample & update EMA travel time estimate
      const segSample = segmentSpeedSamples.get(lane.segmentId) ?? {
        sumRatio: 0,
        count: 0,
        stopped: 0,
      };
      segSample.sumRatio += clamp(v.speed / Math.max(2, lane.speedLimit), 0, 1);
      segSample.count++;
      if (v.speed < 1.0) segSample.stopped++;
      segmentSpeedSamples.set(lane.segmentId, segSample);

      if (v.s >= lane.length) {
        // Reached end of lane: either complete trip or enter intersection turn
        const isDest = v.laneId === v.destLaneId && v.routeIndex >= v.routeLaneIds.length - 1;
        if (isDest || lane.outgoingTurnIds.length === 0) {
          completedVehicleIds.push(v.id);
          continue;
        }

        const nextStep = resolveNextTurnForVehicle(v, graph);
        let chosenTurn = nextStep?.turn ?? null;

        if (nextStep) {
          v.routeIndex = nextStep.nextRouteIndex;
        } else {
          // Emergency fallback turn if route got invalidated mid-intersection
          const fallbackId = lane.outgoingTurnIds[0];
          chosenTurn = fallbackId ? graph.turnById.get(fallbackId) ?? null : null;
        }

        if (!chosenTurn) {
          completedVehicleIds.push(v.id);
          continue;
        }

        // Update rolling EMA travel time on this lane
        const instSpeed = Math.max(1.8, (v.speed + lane.speedLimit * 0.5) * 0.65);
        const obsTime = lane.length / instSpeed;
        lane.emaTravelTime = lane.emaTravelTime * 0.85 + obsTime * 0.15;

        const overflow = v.s - lane.length;
        v.onTurn = true;
        v.turnId = chosenTurn.id;
        v.s = Math.min(overflow, chosenTurn.length * 0.4);
      }
    }

    // Update world (x, y, heading) from current lane/turn sample + lateral animation offset
    if (v.onTurn) {
      const turn = graph.turnById.get(v.turnId);
      if (turn) {
        const pt = sampleArc(turn.samples, v.s);
        v.x = pt.x + pt.ty * v.visualLatOffset;
        v.y = pt.y - pt.tx * v.visualLatOffset;
        v.heading = Math.atan2(pt.ty, pt.tx);
      }
    } else {
      const lane = graph.laneById.get(v.laneId);
      if (lane) {
        const pt = sampleArc(lane.samples, v.s);
        v.x = pt.x + pt.ty * v.visualLatOffset;
        v.y = pt.y - pt.tx * v.visualLatOffset;
        v.heading = Math.atan2(pt.ty, pt.tx);
      }
    }
  }

  // Slowly relax EMA travel time toward freeflow on empty lanes so cleared jams recover
  for (const lane of graph.lanes) {
    if (!laneBuckets.has(lane.id)) {
      const freeflow = lane.length / Math.max(2, lane.speedLimit);
      lane.emaTravelTime += (freeflow - lane.emaTravelTime) * Math.min(1, dt * 0.08);
    } else {
      // Also bump EMA slightly if vehicles are queued
      const q = laneQueueCounts.get(lane.id) ?? 0;
      if (q > 0) {
        const penalty = q * 2.2;
        const target = lane.length / Math.max(2, lane.speedLimit) + penalty;
        lane.emaTravelTime += (target - lane.emaTravelTime) * Math.min(1, dt * 0.25);
      }
    }
  }

  void simTime;
  return {
    completedVehicleIds,
    laneQueueCounts,
    gridlockedCount,
    segmentSpeedSamples,
  };
}
