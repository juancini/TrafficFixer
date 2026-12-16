import {
  buildBezierArcSamples,
  clamp,
  cross,
  dot,
  intersectLineSegments,
  laneLateralOffset,
  lerpVec,
  normalize,
  sub,
} from './math.ts';
import type {
  CompiledGraph,
  CompiledLane,
  ConflictPoint,
  RoadNetworkData,
  RoadNode,
  RoadSegment,
  SignalPhase,
  SignalPlan,
  TravelDir,
  TurnConnection,
  TurnKind,
} from './types.ts';

export function makeTurnOverrideKey(
  nodeId: number,
  fromSegmentId: number,
  fromLaneIndex: number,
  toSegmentId: number,
  toLaneIndex: number
): string {
  return `${nodeId}:${fromSegmentId}:${fromLaneIndex}->${toSegmentId}:${toLaneIndex}`;
}

function classifyTurnKind(inTan: { x: number; y: number }, outTan: { x: number; y: number }): TurnKind {
  const c = cross(inTan, outTan);
  const d = dot(inTan, outTan);
  const angle = Math.atan2(c, d); // + = left (CCW), - = right (CW)
  const deg = (angle * 180) / Math.PI;
  if (Math.abs(deg) <= 38) return 'straight';
  if (deg < -38 && deg >= -142) return 'right';
  if (deg > 38 && deg <= 142) return 'left';
  return 'uturn';
}

function defaultTurnEnabled(
  turnKind: TurnKind,
  fromCount: number,
  fromIdx: number,
  toCount: number,
  toIdx: number,
  fromSeg: RoadSegment,
  toSeg: RoadSegment,
  inSegCountAtNode: number,
  outSegCountAtNode: number
): boolean {
  // Never allow U-turns at normal intersections (only at dead-end 1-segment turnarounds)
  if (turnKind === 'uturn') {
    return inSegCountAtNode === 1 && outSegCountAtNode === 1 && fromIdx === 0 && toIdx === 0;
  }

  // Roundabouts: allow seamless circulating + entry/exit across lanes
  if (fromSeg.isRoundabout || toSeg.isRoundabout) {
    if (fromSeg.isRoundabout && toSeg.isRoundabout) {
      return fromIdx === toIdx || Math.abs(fromIdx - toIdx) <= 1;
    }
    if (fromSeg.isRoundabout && !toSeg.isRoundabout) {
      // Exiting roundabout: outer lanes (higher index) or any single-lane match
      return fromIdx >= Math.max(0, fromCount - 2) || toIdx === toCount - 1;
    }
    // Entering roundabout
    return toCount === 1 || Math.abs(fromIdx - toIdx) <= 1 || fromIdx === toIdx;
  }

  if (fromCount === 1) {
    return toIdx === 0 || toCount <= 2;
  }

  if (turnKind === 'straight') {
    const mapped = clamp(fromIdx, 0, toCount - 1);
    return toIdx === mapped || (toCount > fromCount && Math.abs(toIdx - fromIdx) <= 1);
  }

  if (turnKind === 'left') {
    // Argentina right-hand traffic: innermost lane (0) turns left
    const allowedFrom = fromIdx === 0 || (fromCount >= 3 && fromIdx === 1);
    const allowedTo = toIdx === 0 || (toCount >= 2 && toIdx <= 1);
    return allowedFrom && allowedTo;
  }

  // Right turn: outermost lane (fromCount - 1) turns right
  const allowedFrom = fromIdx === fromCount - 1 || (fromCount >= 3 && fromIdx === fromCount - 2);
  const allowedTo = toIdx === toCount - 1 || toCount === 1;
  return allowedFrom && allowedTo;
}

/** Ensures a signalized node has a sensible phase plan grouping collinear incoming approaches. */
export function ensureSignalPlan(
  node: RoadNode,
  incomingLanes: CompiledLane[]
): SignalPlan | undefined {
  if (node.control !== 'signal') return undefined;

  // Group distinct incoming segmentIds by approach tangent axis & roundabout membership
  const segInfo = new Map<number, { tx: number; ty: number; isRoundabout: boolean }>();
  for (const lane of incomingLanes) {
    if (!segInfo.has(lane.segmentId) && lane.samples.length > 0) {
      const last = lane.samples[lane.samples.length - 1];
      segInfo.set(lane.segmentId, {
        tx: last.tx,
        ty: last.ty,
        isRoundabout: lane.isRoundabout,
      });
    }
  }
  const segIds = [...segInfo.keys()];
  if (segIds.length === 0) return node.signalPlan;

  // Keep user-edited signal plan if it already has >= 2 phases or references valid segments
  if (
    node.signalPlan &&
    node.signalPlan.phases.length > 0 &&
    node.signalPlan.phases.some((p) => p.greenSegmentIds.some((id) => segInfo.has(id)))
  ) {
    return node.signalPlan;
  }

  // Group into axial pairs (never mixing roundabout circulating lanes with entering avenues)
  const assigned = new Set<number>();
  const phases: SignalPhase[] = [];
  let idx = 1;

  for (const sid of segIds) {
    if (assigned.has(sid)) continue;
    const infoA = segInfo.get(sid)!;
    const group = [sid];
    assigned.add(sid);

    for (const otherId of segIds) {
      if (assigned.has(otherId)) continue;
      const infoB = segInfo.get(otherId)!;
      if (infoA.isRoundabout !== infoB.isRoundabout) continue;
      // Collinear (same or opposite approach) within ~40 degrees
      if (Math.abs(dot({ x: infoA.tx, y: infoA.ty }, { x: infoB.tx, y: infoB.ty })) > 0.76) {
        group.push(otherId);
        assigned.add(otherId);
      }
    }

    phases.push({
      id: `P${idx++}`,
      greenSegmentIds: group,
      durationSec: 20,
      minGreenSec: 8,
      maxGreenSec: 36,
    });
  }

  // Inline / single-approach stoplights (e.g., Plaza España roundabout signals) need an explicit Red hold phase
  const isInlineSinglePhase = phases.length === 1;
  if (isInlineSinglePhase) {
    phases.push({
      id: 'RED',
      greenSegmentIds: [],
      durationSec: 16,
      minGreenSec: 16,
      maxGreenSec: 16,
    });
  }

  const plan: SignalPlan = {
    phases,
    yellowSec: 3,
    allRedSec: 1.5,
    actuated: !isInlineSinglePhase,
  };
  node.signalPlan = plan;
  return plan;
}

export function buildCompiledGraph(network: RoadNetworkData): CompiledGraph {
  const nodeById = new Map<number, RoadNode>();
  for (const n of network.nodes) nodeById.set(n.id, n);

  const segById = new Map<number, RoadSegment>();
  for (const s of network.segments) segById.set(s.id, s);

  // Count how many segments meet at each node to size intersection aprons cleanly
  const nodeSegCounts = new Map<number, number>();
  const nodeMaxHalfWidth = new Map<number, number>();

  for (const seg of network.segments) {
    const totalW =
      (seg.forwardLanes.length + seg.backwardLanes.length) * seg.laneWidth * 0.5;
    for (const nid of [seg.startNodeId, seg.endNodeId]) {
      nodeSegCounts.set(nid, (nodeSegCounts.get(nid) ?? 0) + 1);
      nodeMaxHalfWidth.set(nid, Math.max(nodeMaxHalfWidth.get(nid) ?? 0, totalW));
    }
  }

  const setbackForNode = (nid: number): number => {
    const count = nodeSegCounts.get(nid) ?? 0;
    const isSig = nodeById.get(nid)?.control === 'signal';
    if (count <= 1) return 0;
    if (count === 2) return isSig ? 2.2 : 0.6;
    const hw = nodeMaxHalfWidth.get(nid) ?? 3.2;
    return clamp(hw + 2.8, 5.5, 13.5);
  };

  const lanes: CompiledLane[] = [];
  const laneById = new Map<number, CompiledLane>();
  const lanesBySegmentDir = new Map<string, CompiledLane[]>();
  const incomingByNode = new Map<number, CompiledLane[]>();
  const outgoingByNode = new Map<number, CompiledLane[]>();
  let nextLaneId = 1;

  for (const seg of network.segments) {
    const startSetbackSeg = setbackForNode(seg.startNodeId);
    const endSetbackSeg = setbackForNode(seg.endNodeId);

    const buildDirLanes = (dir: TravelDir, count: number) => {
      const specs = dir === 1 ? seg.forwardLanes : seg.backwardLanes;
      const fromNodeId = dir === 1 ? seg.startNodeId : seg.endNodeId;
      const toNodeId = dir === 1 ? seg.endNodeId : seg.startNodeId;
      const trimStart = dir === 1 ? startSetbackSeg : endSetbackSeg;
      const trimEnd = dir === 1 ? endSetbackSeg : startSetbackSeg;
      const dirLanes: CompiledLane[] = [];

      for (let i = 0; i < count; i++) {
        const lat = laneLateralOffset(seg, dir, i);
        const { samples, length } = buildBezierArcSamples(
          seg.p0,
          seg.p1,
          seg.p2,
          seg.p3,
          24,
          lat,
          dir === -1,
          trimStart,
          trimEnd
        );

        const lane: CompiledLane = {
          id: nextLaneId++,
          segmentId: seg.id,
          dir,
          laneIndex: i,
          role: specs[i]?.role ?? 'general',
          fromNodeId,
          toNodeId,
          speedLimit: seg.speedLimit,
          isRoundabout: seg.isRoundabout,
          layer: seg.layer,
          length,
          samples,
          startSetback: trimStart,
          endSetback: trimEnd,
          emaTravelTime: length / Math.max(2, seg.speedLimit),
          outgoingTurnIds: [],
          incomingTurnIds: [],
          leftAdjLaneId: null,
          rightAdjLaneId: null,
        };

        lanes.push(lane);
        laneById.set(lane.id, lane);
        dirLanes.push(lane);

        if (!incomingByNode.has(toNodeId)) incomingByNode.set(toNodeId, []);
        incomingByNode.get(toNodeId)!.push(lane);

        if (!outgoingByNode.has(fromNodeId)) outgoingByNode.set(fromNodeId, []);
        outgoingByNode.get(fromNodeId)!.push(lane);
      }

      // Wire lateral lane adjacency (0 = innermost/leftmost, count-1 = outermost/rightmost)
      for (let i = 0; i < dirLanes.length; i++) {
        dirLanes[i].leftAdjLaneId = i > 0 ? dirLanes[i - 1].id : null;
        dirLanes[i].rightAdjLaneId = i + 1 < dirLanes.length ? dirLanes[i + 1].id : null;
      }

      lanesBySegmentDir.set(`${seg.id}:${dir}`, dirLanes);
    };

    if (seg.forwardLanes.length > 0) buildDirLanes(1, seg.forwardLanes.length);
    if (seg.backwardLanes.length > 0) buildDirLanes(-1, seg.backwardLanes.length);
  }

  // Generate turn splines + conflict points at each node
  const turns: TurnConnection[] = [];
  const turnById = new Map<number, TurnConnection>();
  const turnsByNodeId = new Map<number, TurnConnection[]>();
  let nextTurnId = 1;

  for (const node of network.nodes) {
    const inLanes = incomingByNode.get(node.id) ?? [];
    const outLanes = outgoingByNode.get(node.id) ?? [];
    if (inLanes.length === 0 || outLanes.length === 0) continue;

    // Ensure signal plan exists if node is signalized
    ensureSignalPlan(node, inLanes);

    const inSegCount = new Set(inLanes.map((l) => l.segmentId)).size;
    const outSegCount = new Set(outLanes.map((l) => l.segmentId)).size;
    const nodeTurns: TurnConnection[] = [];

    for (const fromLane of inLanes) {
      const fromSeg = segById.get(fromLane.segmentId)!;
      const fromEnd = fromLane.samples[fromLane.samples.length - 1];
      const inTan = { x: fromEnd.tx, y: fromEnd.ty };
      const fromDirLanes = lanesBySegmentDir.get(`${fromLane.segmentId}:${fromLane.dir}`)!;

      for (const toLane of outLanes) {
        const toSeg = segById.get(toLane.segmentId)!;
        const toStart = toLane.samples[0];
        const outTan = { x: toStart.tx, y: toStart.ty };
        const toDirLanes = lanesBySegmentDir.get(`${toLane.segmentId}:${toLane.dir}`)!;

        const turnKind: TurnKind =
          fromLane.segmentId === toLane.segmentId
            ? 'uturn'
            : classifyTurnKind(inTan, outTan);

        const key = makeTurnOverrideKey(
          node.id,
          fromLane.segmentId,
          fromLane.laneIndex,
          toLane.segmentId,
          toLane.laneIndex
        );

        const override = network.turnOverrides[key];
        const enabled =
          override !== undefined
            ? override
            : defaultTurnEnabled(
                turnKind,
                fromDirLanes.length,
                fromLane.laneIndex,
                toDirLanes.length,
                toLane.laneIndex,
                fromSeg,
                toSeg,
                inSegCount,
                outSegCount
              );

        const p0 = { x: fromEnd.x, y: fromEnd.y };
        const p3 = { x: toStart.x, y: toStart.y };
        const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
        const handleLen = clamp(chord * 0.44, 1.2, 18);
        const p1 = { x: p0.x + inTan.x * handleLen, y: p0.y + inTan.y * handleLen };
        const p2 = { x: p3.x - outTan.x * handleLen, y: p3.y - outTan.y * handleLen };

        const { samples, length } =
          chord < 0.8
            ? {
                samples: [
                  { s: 0, x: p0.x, y: p0.y, tx: inTan.x, ty: inTan.y },
                  {
                    s: Math.max(0.5, chord),
                    x: p3.x,
                    y: p3.y,
                    tx: outTan.x,
                    ty: outTan.y,
                  },
                ],
                length: Math.max(0.5, chord),
              }
            : buildBezierArcSamples(p0, p1, p2, p3, 12);

        const turn: TurnConnection = {
          id: nextTurnId++,
          key,
          nodeId: node.id,
          fromLaneId: fromLane.id,
          toLaneId: toLane.id,
          fromSegmentId: fromLane.segmentId,
          toSegmentId: toLane.segmentId,
          fromLaneIndex: fromLane.laneIndex,
          toLaneIndex: toLane.laneIndex,
          turnKind,
          enabled,
          length,
          samples,
          conflicts: [],
        };

        turns.push(turn);
        turnById.set(turn.id, turn);
        nodeTurns.push(turn);

        if (enabled) {
          fromLane.outgoingTurnIds.push(turn.id);
          toLane.incomingTurnIds.push(turn.id);
        }
      }
    }

    // Fallback: ensure every incoming lane that *can* reach at least one non-U-turn exit gets at least 1 enabled turn if no override explicitly blocked all turns
    for (const fromLane of inLanes) {
      if (fromLane.outgoingTurnIds.length > 0) continue;
      const candidates = nodeTurns.filter(
        (t) =>
          t.fromLaneId === fromLane.id &&
          t.turnKind !== 'uturn' &&
          network.turnOverrides[t.key] !== false
      );
      if (candidates.length > 0) {
        // Pick straightest fallback
        const best = candidates[0];
        best.enabled = true;
        fromLane.outgoingTurnIds.push(best.id);
        laneById.get(best.toLaneId)!.incomingTurnIds.push(best.id);
      }
    }

    // Compute geometric conflict points between enabled turns inside this node
    const enabledTurns = nodeTurns.filter((t) => t.enabled);
    for (let i = 0; i < enabledTurns.length; i++) {
      for (let j = i + 1; j < enabledTurns.length; j++) {
        const a = enabledTurns[i];
        const b = enabledTurns[j];
        if (a.fromLaneId === b.fromLaneId) continue;
        // Same source segment parallel lanes rarely conflict unless crossing
        const hit = findTurnConflict(a, b);
        if (!hit) continue;

        const aFrom = laneById.get(a.fromLaneId)!;
        const bFrom = laneById.get(b.fromLaneId)!;

        // Roundabout priority: entering traffic yields to circulating roundabout traffic
        let aYields = false;
        let bYields = false;
        if (aFrom.isRoundabout && !bFrom.isRoundabout) {
          bYields = true;
        } else if (bFrom.isRoundabout && !aFrom.isRoundabout) {
          aYields = true;
        } else if (a.turnKind === 'left' && b.turnKind !== 'left') {
          aYields = true;
        } else if (b.turnKind === 'left' && a.turnKind !== 'left') {
          bYields = true;
        } else if (aFrom.speedLimit !== bFrom.speedLimit) {
          aYields = aFrom.speedLimit < bFrom.speedLimit;
          bYields = !aYields;
        } else {
          // Deterministic tie-break prevents symmetric deadlocks
          aYields = a.id > b.id;
          bYields = !aYields;
        }

        const cpA: ConflictPoint = {
          otherTurnId: b.id,
          myS: hit.sA,
          otherS: hit.sB,
          yieldsToOther: aYields,
        };
        const cpB: ConflictPoint = {
          otherTurnId: a.id,
          myS: hit.sB,
          otherS: hit.sA,
          yieldsToOther: bYields,
        };
        a.conflicts.push(cpA);
        b.conflicts.push(cpB);
      }
    }

    turnsByNodeId.set(node.id, nodeTurns);
  }

  // Identify portal entry lanes, sink exit lanes, and dead-end nodes
  const portalLaneIds: number[] = [];
  const sinkLaneIds: number[] = [];
  const deadEndNodeIds: number[] = [];

  for (const lane of lanes) {
    const fromNode = nodeById.get(lane.fromNodeId);
    const toNode = nodeById.get(lane.toNodeId);
    if ((fromNode?.isPortal || lane.incomingTurnIds.length === 0) && lane.outgoingTurnIds.length > 0) {
      portalLaneIds.push(lane.id);
    }
    if (toNode?.isPortal || lane.outgoingTurnIds.length === 0) {
      sinkLaneIds.push(lane.id);
      if (lane.outgoingTurnIds.length === 0 && toNode && !toNode.isPortal) {
        deadEndNodeIds.push(toNode.id);
      }
    }
  }

  return {
    lanes,
    laneById,
    turns,
    turnById,
    turnsByNodeId,
    lanesBySegmentDir,
    portalLaneIds,
    sinkLaneIds,
    deadEndNodeIds: [...new Set(deadEndNodeIds)],
  };
}

function findTurnConflict(
  a: TurnConnection,
  b: TurnConnection
): { sA: number; sB: number } | null {
  for (let i = 1; i < a.samples.length; i++) {
    const a0 = a.samples[i - 1];
    const a1 = a.samples[i];
    for (let j = 1; j < b.samples.length; j++) {
      const b0 = b.samples[j - 1];
      const b1 = b.samples[j];
      const hit = intersectLineSegments(a0, a1, b0, b1);
      if (hit) {
        const sA = a0.s + hit.u * (a1.s - a0.s);
        const sB = b0.s + hit.v * (b1.s - b0.s);
        // Ignore shared origin/destination edge touch if same start/end segment
        if (a.fromSegmentId === b.fromSegmentId && sA < 2 && sB < 2) continue;
        if (a.toSegmentId === b.toSegmentId && a.length - sA < 2 && b.length - sB < 2) continue;
        return { sA, sB };
      }
    }
  }
  return null;
}

/** Helper to compute tangent direction of a segment endpoint for snapping / previewing. */
export function segmentEndTangent(seg: RoadSegment, atStart: boolean): { x: number; y: number } {
  if (atStart) {
    const d = sub(seg.p1, seg.p0);
    return Math.hypot(d.x, d.y) > 0.1 ? normalize(d) : normalize(sub(seg.p3, seg.p0));
  }
  const d = sub(seg.p3, seg.p2);
  return Math.hypot(d.x, d.y) > 0.1 ? normalize(d) : normalize(sub(seg.p3, seg.p0));
}

export function newBezierFromEndpoints(a: { x: number; y: number }, b: { x: number; y: number }) {
  return {
    p0: { x: a.x, y: a.y },
    p1: lerpVec(a, b, 1 / 3),
    p2: lerpVec(a, b, 2 / 3),
    p3: { x: b.x, y: b.y },
  };
}
