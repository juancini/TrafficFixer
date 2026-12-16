import { makeTurnOverrideKey, newBezierFromEndpoints } from './graphBuilder.ts';
import {
  clamp,
  dist,
  evalCubicBezier,
  lerpVec,
  normalize,
  splitCubicBezier,
  sub,
} from './math.ts';
import type {
  HighwayClass,
  LaneSpec,
  NodeControlType,
  RoadNetworkData,
  RoadNode,
  RoadSegment,
  SignalPlan,
  Vec2,
} from './types.ts';

export function cloneNetwork(net: RoadNetworkData): RoadNetworkData {
  return structuredClone(net);
}

export function findNode(net: RoadNetworkData, nodeId: number): RoadNode | undefined {
  return net.nodes.find((n) => n.id === nodeId);
}

export function findSegment(net: RoadNetworkData, segmentId: number): RoadSegment | undefined {
  return net.segments.find((s) => s.id === segmentId);
}

export function moveNode(net: RoadNetworkData, nodeId: number, x: number, y: number): boolean {
  const node = findNode(net, nodeId);
  if (!node) return false;
  const dx = x - node.x;
  const dy = y - node.y;
  node.x = x;
  node.y = y;

  for (const seg of net.segments) {
    if (seg.startNodeId === nodeId) {
      seg.p0 = { x, y };
      seg.p1 = { x: seg.p1.x + dx * 0.65, y: seg.p1.y + dy * 0.65 };
    }
    if (seg.endNodeId === nodeId) {
      seg.p3 = { x, y };
      seg.p2 = { x: seg.p2.x + dx * 0.65, y: seg.p2.y + dy * 0.65 };
    }
  }
  return true;
}

export function updateSegmentHandles(
  net: RoadNetworkData,
  segmentId: number,
  p1: Vec2,
  p2: Vec2
): boolean {
  const seg = findSegment(net, segmentId);
  if (!seg) return false;
  seg.p1 = { x: p1.x, y: p1.y };
  seg.p2 = { x: p2.x, y: p2.y };
  return true;
}

export interface AddRoadOptions {
  name?: string;
  forwardLanes?: LaneSpec[];
  backwardLanes?: LaneSpec[];
  speedLimit?: number;
  highwayClass?: HighwayClass;
  isRoundabout?: boolean;
  layer?: number;
  via?: Vec2;
}

export function addRoadSegment(
  net: RoadNetworkData,
  start: { nodeId?: number; pos: Vec2 },
  end: { nodeId?: number; pos: Vec2 },
  opts: AddRoadOptions = {}
): { segment: RoadSegment; startNode: RoadNode; endNode: RoadNode } {
  const layer = opts.layer ?? 0;

  let startNode = start.nodeId !== undefined ? findNode(net, start.nodeId) : undefined;
  if (!startNode) {
    startNode = {
      id: net.nextNodeId++,
      x: start.pos.x,
      y: start.pos.y,
      control: 'uncontrolled',
      layer,
      isPortal: false,
    };
    net.nodes.push(startNode);
  }

  let endNode = end.nodeId !== undefined ? findNode(net, end.nodeId) : undefined;
  if (!endNode) {
    endNode = {
      id: net.nextNodeId++,
      x: end.pos.x,
      y: end.pos.y,
      control: 'uncontrolled',
      layer,
      isPortal: false,
    };
    net.nodes.push(endNode);
  }

  let p0 = { x: startNode.x, y: startNode.y };
  let p3 = { x: endNode.x, y: endNode.y };
  let p1: Vec2;
  let p2: Vec2;

  if (opts.via) {
    // Quadratic-like curved guide through `via` at t=0.5
    const mid = lerpVec(p0, p3, 0.5);
    const offset = sub(opts.via, mid);
    const c1 = lerpVec(p0, p3, 1 / 3);
    const c2 = lerpVec(p0, p3, 2 / 3);
    p1 = { x: c1.x + offset.x * 1.333, y: c1.y + offset.y * 1.333 };
    p2 = { x: c2.x + offset.x * 1.333, y: c2.y + offset.y * 1.333 };
  } else {
    const bez = newBezierFromEndpoints(p0, p3);
    p1 = bez.p1;
    p2 = bez.p2;
  }

  const seg: RoadSegment = {
    id: net.nextSegmentId++,
    name: opts.name ?? 'Nueva Calle',
    startNodeId: startNode.id,
    endNodeId: endNode.id,
    p0,
    p1,
    p2,
    p3,
    forwardLanes: (opts.forwardLanes ?? [{ role: 'general' }]).map((l) => ({ ...l })),
    backwardLanes: (opts.backwardLanes ?? [{ role: 'general' }]).map((l) => ({ ...l })),
    speedLimit: opts.speedLimit ?? 40 / 3.6,
    highwayClass: opts.highwayClass ?? 'secondary',
    isRoundabout: opts.isRoundabout ?? false,
    layer,
    laneWidth: 3.2,
  };

  net.segments.push(seg);
  return { segment: seg, startNode, endNode };
}

export function splitSegmentAt(
  net: RoadNetworkData,
  segmentId: number,
  tNorm: number
): { newNode: RoadNode; segA: RoadSegment; segB: RoadSegment } | null {
  const idx = net.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return null;
  const orig = net.segments[idx];
  const t = clamp(tNorm, 0.12, 0.88);
  const [bezA, bezB] = splitCubicBezier(orig.p0, orig.p1, orig.p2, orig.p3, t);
  const splitPt = bezA[3];

  const newNode: RoadNode = {
    id: net.nextNodeId++,
    x: splitPt.x,
    y: splitPt.y,
    control: orig.isRoundabout ? 'roundabout' : 'uncontrolled',
    layer: orig.layer,
    isPortal: false,
  };
  net.nodes.push(newNode);

  const segA: RoadSegment = {
    ...orig,
    id: net.nextSegmentId++,
    startNodeId: orig.startNodeId,
    endNodeId: newNode.id,
    p0: { ...bezA[0] },
    p1: { ...bezA[1] },
    p2: { ...bezA[2] },
    p3: { ...bezA[3] },
    forwardLanes: orig.forwardLanes.map((l) => ({ ...l })),
    backwardLanes: orig.backwardLanes.map((l) => ({ ...l })),
  };

  const segB: RoadSegment = {
    ...orig,
    id: net.nextSegmentId++,
    startNodeId: newNode.id,
    endNodeId: orig.endNodeId,
    p0: { ...bezB[0] },
    p1: { ...bezB[1] },
    p2: { ...bezB[2] },
    p3: { ...bezB[3] },
    forwardLanes: orig.forwardLanes.map((l) => ({ ...l })),
    backwardLanes: orig.backwardLanes.map((l) => ({ ...l })),
  };

  net.segments.splice(idx, 1, segA, segB);

  // Remap signal greenSegmentIds referencing the old segment ID at endpoints
  for (const n of net.nodes) {
    if (!n.signalPlan) continue;
    for (const p of n.signalPlan.phases) {
      if (p.greenSegmentIds.includes(orig.id)) {
        p.greenSegmentIds = p.greenSegmentIds.flatMap((id) =>
          id === orig.id
            ? n.id === orig.startNodeId
              ? [segA.id]
              : n.id === orig.endNodeId
                ? [segB.id]
                : [segA.id, segB.id]
            : [id]
        );
      }
    }
  }

  return { newNode, segA, segB };
}

export interface SegmentPatch {
  name?: string;
  forwardLanes?: LaneSpec[];
  backwardLanes?: LaneSpec[];
  speedLimit?: number;
  isRoundabout?: boolean;
  reverseDirection?: boolean;
}

export function updateSegmentConfig(
  net: RoadNetworkData,
  segmentId: number,
  patch: SegmentPatch
): boolean {
  const seg = findSegment(net, segmentId);
  if (!seg) return false;

  if (patch.name !== undefined) seg.name = patch.name;
  if (patch.forwardLanes !== undefined) {
    seg.forwardLanes = patch.forwardLanes.map((l) => ({ ...l }));
  }
  if (patch.backwardLanes !== undefined) {
    seg.backwardLanes = patch.backwardLanes.map((l) => ({ ...l }));
  }
  if (patch.speedLimit !== undefined) seg.speedLimit = clamp(patch.speedLimit, 4, 36);
  if (patch.isRoundabout !== undefined) seg.isRoundabout = patch.isRoundabout;

  if (patch.reverseDirection) {
    const tmpStart = seg.startNodeId;
    seg.startNodeId = seg.endNodeId;
    seg.endNodeId = tmpStart;
    const tmpP0 = seg.p0;
    const tmpP1 = seg.p1;
    seg.p0 = seg.p3;
    seg.p1 = seg.p2;
    seg.p2 = tmpP1;
    seg.p3 = tmpP0;
    const tmpFwd = seg.forwardLanes;
    seg.forwardLanes = seg.backwardLanes;
    seg.backwardLanes = tmpFwd;
  }

  // Ensure at least 1 lane exists in at least one direction
  if (seg.forwardLanes.length === 0 && seg.backwardLanes.length === 0) {
    seg.forwardLanes = [{ role: 'general' }];
  }
  return true;
}

export function setNodeControl(
  net: RoadNetworkData,
  nodeId: number,
  control: NodeControlType,
  signalPlan?: SignalPlan
): boolean {
  const node = findNode(net, nodeId);
  if (!node) return false;
  node.control = control;
  if (signalPlan) node.signalPlan = structuredClone(signalPlan);
  else if (control !== 'signal') delete node.signalPlan;
  return true;
}

export function setTurnOverride(
  net: RoadNetworkData,
  nodeId: number,
  fromSegmentId: number,
  fromLaneIndex: number,
  toSegmentId: number,
  toLaneIndex: number,
  enabled: boolean
): void {
  const key = makeTurnOverrideKey(
    nodeId,
    fromSegmentId,
    fromLaneIndex,
    toSegmentId,
    toLaneIndex
  );
  net.turnOverrides[key] = enabled;
}

function pruneOrphanedNodes(net: RoadNetworkData): void {
  const used = new Set<number>();
  for (const s of net.segments) {
    used.add(s.startNodeId);
    used.add(s.endNodeId);
  }
  net.nodes = net.nodes.filter((n) => used.has(n.id));
}

export function bulldozeSegment(net: RoadNetworkData, segmentId: number): boolean {
  const idx = net.segments.findIndex((s) => s.id === segmentId);
  if (idx === -1) return false;
  net.segments.splice(idx, 1);

  for (const n of net.nodes) {
    if (n.signalPlan) {
      for (const p of n.signalPlan.phases) {
        p.greenSegmentIds = p.greenSegmentIds.filter((id) => id !== segmentId);
      }
    }
  }
  pruneOrphanedNodes(net);
  return true;
}

export function bulldozeNode(net: RoadNetworkData, nodeId: number): boolean {
  const exists = net.nodes.some((n) => n.id === nodeId);
  if (!exists) return false;
  const removedSegs = new Set(
    net.segments
      .filter((s) => s.startNodeId === nodeId || s.endNodeId === nodeId)
      .map((s) => s.id)
  );
  net.segments = net.segments.filter((s) => !removedSegs.has(s.id));
  net.nodes = net.nodes.filter((n) => n.id !== nodeId);
  pruneOrphanedNodes(net);
  return true;
}

/**
 * Converts a junction node into a proper counter-clockwise (Argentina right-hand traffic)
 * multi-lane roundabout ring connected smoothly to all incident roads.
 */
export function convertNodeToRoundabout(
  net: RoadNetworkData,
  nodeId: number,
  radiusMeters = 20,
  ringLanes = 2
): boolean {
  const centerNode = findNode(net, nodeId);
  if (!centerNode) return false;

  const incident = net.segments.filter(
    (s) => s.startNodeId === nodeId || s.endNodeId === nodeId
  );
  if (incident.length < 3) return false;

  const cx = centerNode.x;
  const cy = centerNode.y;

  // Find trim point for each incident segment around `radiusMeters` from centerNode
  const ringJoints: Array<{
    angle: number;
    node: RoadNode;
  }> = [];

  for (const seg of incident) {
    const startsAtCenter = seg.startNodeId === nodeId;
    const totalLen = Math.max(10, dist(seg.p0, seg.p3));
    const frac = clamp(radiusMeters / totalLen, 0.15, 0.7);
    const tSplit = startsAtCenter ? frac : 1 - frac;
    const [bezA, bezB] = splitCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, tSplit);
    const pt = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, tSplit);

    // Push exact point onto circle of radius `radiusMeters` for crisp geometry
    const dir = normalize({ x: pt.x - cx, y: pt.y - cy });
    const ringPt = { x: cx + dir.x * radiusMeters, y: cy + dir.y * radiusMeters };

    const jointNode: RoadNode = {
      id: net.nextNodeId++,
      x: ringPt.x,
      y: ringPt.y,
      control: 'roundabout',
      layer: centerNode.layer,
      isPortal: false,
    };
    net.nodes.push(jointNode);

    if (startsAtCenter) {
      seg.startNodeId = jointNode.id;
      seg.p0 = { ...ringPt };
      seg.p1 = { ...bezB[1] };
      seg.p2 = { ...bezB[2] };
      seg.p3 = { ...bezB[3] };
    } else {
      seg.endNodeId = jointNode.id;
      seg.p0 = { ...bezA[0] };
      seg.p1 = { ...bezA[1] };
      seg.p2 = { ...bezA[2] };
      seg.p3 = { ...ringPt };
    }

    ringJoints.push({ angle: Math.atan2(dir.y, dir.x), node: jointNode });
  }

  // Remove old center node
  net.nodes = net.nodes.filter((n) => n.id !== nodeId);

  // Sort joints counter-clockwise (Argentina right-hand drive circulates CCW!)
  ringJoints.sort((a, b) => a.angle - b.angle);

  const lanes: LaneSpec[] = Array.from({ length: clamp(ringLanes, 1, 4) }, () => ({
    role: 'general',
  }));

  for (let i = 0; i < ringJoints.length; i++) {
    const a = ringJoints[i];
    const b = ringJoints[(i + 1) % ringJoints.length];
    let dTheta = b.angle - a.angle;
    if (dTheta <= 0) dTheta += Math.PI * 2;

    // Circular arc cubic Bezier approximation factor k = (4/3)*tan(theta/4)
    const k = (4 / 3) * Math.tan(dTheta / 4) * radiusMeters;
    const tanA = { x: -Math.sin(a.angle), y: Math.cos(a.angle) };
    const tanB = { x: -Math.sin(b.angle), y: Math.cos(b.angle) };

    const p0 = { x: a.node.x, y: a.node.y };
    const p3 = { x: b.node.x, y: b.node.y };
    const p1 = { x: p0.x + tanA.x * k, y: p0.y + tanA.y * k };
    const p2 = { x: p3.x - tanB.x * k, y: p3.y - tanB.y * k };

    net.segments.push({
      id: net.nextSegmentId++,
      name: 'Rotonda Nueva',
      startNodeId: a.node.id,
      endNodeId: b.node.id,
      p0,
      p1,
      p2,
      p3,
      forwardLanes: lanes.map((l) => ({ ...l })),
      backwardLanes: [],
      speedLimit: 40 / 3.6,
      highwayClass: 'roundabout',
      isRoundabout: true,
      layer: centerNode.layer,
      laneWidth: 3.2,
    });
  }

  return true;
}
