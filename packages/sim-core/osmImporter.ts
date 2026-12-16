import { dist, lerpVec, sub, len, clamp } from './math.ts';
import type {
  HighwayClass,
  LaneSpec,
  NodeControlType,
  RoadNetworkData,
  RoadNode,
  RoadSegment,
  Vec2,
} from './types.ts';

export interface RawOsmNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}

export interface RawOsmWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

export interface RawOsmExtract {
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  elements: Array<RawOsmNode | RawOsmWay>;
}

const EARTH_RADIUS_M = 6371000;

export function projectLatLon(
  lat: number,
  lon: number,
  originLat: number,
  originLon: number
): Vec2 {
  const rad = Math.PI / 180;
  const x = (lon - originLon) * rad * EARTH_RADIUS_M * Math.cos(originLat * rad);
  const y = (lat - originLat) * rad * EARTH_RADIUS_M;
  return { x, y };
}

function parseSpeedMps(tags: Record<string, string>, highway: string, isRoundabout: boolean): number {
  if (tags.maxspeed) {
    const parsed = parseFloat(tags.maxspeed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return clamp(parsed / 3.6, 5, 33);
    }
  }
  if (isRoundabout) return 40 / 3.6;
  if (highway.includes('primary')) return 60 / 3.6;
  if (highway.includes('secondary')) return 50 / 3.6;
  if (highway.includes('tertiary')) return 40 / 3.6;
  if (highway === 'living_street') return 20 / 3.6;
  return 40 / 3.6;
}

function parseHighwayClass(highway: string, isRoundabout: boolean, layer: number): HighwayClass {
  if (layer < 0) return 'tunnel';
  if (isRoundabout) return 'roundabout';
  if (highway.includes('primary') || highway.includes('trunk') || highway.includes('motorway')) {
    return 'primary';
  }
  if (highway.includes('secondary')) return 'secondary';
  if (highway.includes('tertiary')) return 'tertiary';
  return 'residential';
}

function makeLanes(count: number, busMask?: string[]): LaneSpec[] {
  const specs: LaneSpec[] = [];
  for (let i = 0; i < count; i++) {
    const isBus = busMask ? busMask[i] === 'designated' || busMask[i] === 'yes' : false;
    specs.push({ role: isBus ? 'bus' : 'general' });
  }
  return specs;
}

function parseLanesAndOneway(
  tags: Record<string, string>,
  highway: string,
  isRoundabout: boolean
): { forwardLanes: LaneSpec[]; backwardLanes: LaneSpec[] } {
  const onewayTag = tags.oneway;
  const isOneway =
    onewayTag === 'yes' ||
    onewayTag === '1' ||
    onewayTag === 'true' ||
    isRoundabout ||
    highway.endsWith('_link');
  const isReverseOneway = onewayTag === '-1';

  const totalParsed = tags.lanes ? parseInt(tags.lanes, 10) : NaN;
  const fwdParsed = tags['lanes:forward'] ? parseInt(tags['lanes:forward'], 10) : NaN;
  const bwdParsed = tags['lanes:backward'] ? parseInt(tags['lanes:backward'], 10) : NaN;

  const defaultOneWayLanes = highway.includes('primary') ? 3 : highway.includes('secondary') ? 2 : 1;
  const defaultTwoWayPerDir = highway.includes('primary') ? 2 : 1;

  if (isReverseOneway) {
    const count = clamp(Number.isFinite(totalParsed) ? totalParsed : defaultOneWayLanes, 1, 5);
    return { forwardLanes: [], backwardLanes: makeLanes(count) };
  }

  if (isOneway) {
    const count = clamp(
      Number.isFinite(fwdParsed)
        ? fwdParsed
        : Number.isFinite(totalParsed)
          ? totalParsed
          : defaultOneWayLanes,
      1,
      5
    );
    return { forwardLanes: makeLanes(count), backwardLanes: [] };
  }

  let fwdCount = defaultTwoWayPerDir;
  let bwdCount = defaultTwoWayPerDir;
  if (Number.isFinite(fwdParsed) && Number.isFinite(bwdParsed)) {
    fwdCount = fwdParsed;
    bwdCount = bwdParsed;
  } else if (Number.isFinite(totalParsed) && totalParsed >= 2) {
    fwdCount = Math.ceil(totalParsed / 2);
    bwdCount = Math.floor(totalParsed / 2);
  }

  return {
    forwardLanes: makeLanes(clamp(fwdCount, 1, 4)),
    backwardLanes: makeLanes(clamp(bwdCount, 1, 4)),
  };
}

/**
 * Least-squares cubic Bezier fit to an ordered polyline [pts[0]..pts[n-1]]
 * keeping endpoints fixed at p0=pts[0], p3=pts[n-1].
 */
export function fitCubicBezierToPolyline(pts: Vec2[]): { p0: Vec2; p1: Vec2; p2: Vec2; p3: Vec2 } {
  const n = pts.length;
  const p0 = { ...pts[0] };
  const p3 = { ...pts[n - 1] };

  if (n <= 2) {
    return {
      p0,
      p1: lerpVec(p0, p3, 1 / 3),
      p2: lerpVec(p0, p3, 2 / 3),
      p3,
    };
  }

  if (n === 3) {
    // Pass near middle point at t=0.5: B(0.5) = 0.125*p0 + 0.375*(p1+p2) + 0.125*p3
    const mid = pts[1];
    const chord1 = lerpVec(p0, p3, 1 / 3);
    const chord2 = lerpVec(p0, p3, 2 / 3);
    const b05 = lerpVec(p0, p3, 0.5);
    const offset = sub(mid, b05);
    return {
      p0,
      p1: { x: chord1.x + offset.x * 1.333, y: chord1.y + offset.y * 1.333 },
      p2: { x: chord2.x + offset.x * 1.333, y: chord2.y + offset.y * 1.333 },
      p3,
    };
  }

  // Chord-length parameterization
  const u: number[] = [0];
  let total = 0;
  for (let i = 1; i < n; i++) {
    total += dist(pts[i - 1], pts[i]);
    u.push(total);
  }
  if (total < 1e-6) {
    return { p0, p1: p0, p2: p3, p3 };
  }
  for (let i = 1; i < n; i++) u[i] /= total;

  // Solve 2x2 least squares for p1, p2:
  // A1(t) = 3*(1-t)^2*t, A2(t) = 3*(1-t)*t^2
  let c11 = 0;
  let c12 = 0;
  let c22 = 0;
  let rhs1x = 0;
  let rhs1y = 0;
  let rhs2x = 0;
  let rhs2y = 0;

  for (let i = 1; i < n - 1; i++) {
    const t = u[i];
    const mt = 1 - t;
    const b0 = mt * mt * mt;
    const a1 = 3 * mt * mt * t;
    const a2 = 3 * mt * t * t;
    const b3 = t * t * t;

    const rx = pts[i].x - (b0 * p0.x + b3 * p3.x);
    const ry = pts[i].y - (b0 * p0.y + b3 * p3.y);

    c11 += a1 * a1;
    c12 += a1 * a2;
    c22 += a2 * a2;
    rhs1x += a1 * rx;
    rhs1y += a1 * ry;
    rhs2x += a2 * rx;
    rhs2y += a2 * ry;
  }

  const det = c11 * c22 - c12 * c12;
  if (Math.abs(det) < 1e-8) {
    return {
      p0,
      p1: lerpVec(p0, p3, 1 / 3),
      p2: lerpVec(p0, p3, 2 / 3),
      p3,
    };
  }

  const p1 = {
    x: (c22 * rhs1x - c12 * rhs2x) / det,
    y: (c22 * rhs1y - c12 * rhs2y) / det,
  };
  const p2 = {
    x: (-c12 * rhs1x + c11 * rhs2x) / det,
    y: (-c12 * rhs1y + c11 * rhs2y) / det,
  };

  // Guard against wildly overshooting handles on noisy vertices
  const chord = Math.max(1, dist(p0, p3));
  if (dist(p0, p1) > chord * 1.4 || dist(p3, p2) > chord * 1.4) {
    return {
      p0,
      p1: lerpVec(p0, p3, 1 / 3),
      p2: lerpVec(p0, p3, 2 / 3),
      p3,
    };
  }

  return { p0, p1, p2, p3 };
}

function maxPolylineChordDeviation(pts: Vec2[]): number {
  if (pts.length <= 2) return 0;
  const a = pts[0];
  const b = pts[pts.length - 1];
  const ab = sub(b, a);
  const abLen = Math.max(1e-6, len(ab));
  let maxD = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const ap = sub(pts[i], a);
    const crossVal = Math.abs(ab.x * ap.y - ab.y * ap.x) / abLen;
    if (crossVal > maxD) maxD = crossVal;
  }
  return maxD;
}

/**
 * Splits a chain of points recursively if a single cubic Bezier would struggle
 * (e.g., long roundabout arc > 90 deg or > 90m with large curvature).
 */
function subdividePolylineChunks(pts: Vec2[]): Vec2[][] {
  if (pts.length <= 3) return [pts];
  const chord = dist(pts[0], pts[pts.length - 1]);
  const dev = maxPolylineChordDeviation(pts);
  // If closed loop or sharp curve (chord < 2*dev or very long arc), split at midpoint
  if ((chord < 2.2 * dev && pts.length >= 4) || (chord > 95 && dev > 8 && pts.length >= 5)) {
    const mid = Math.floor(pts.length / 2);
    return [
      ...subdividePolylineChunks(pts.slice(0, mid + 1)),
      ...subdividePolylineChunks(pts.slice(mid)),
    ];
  }
  return [pts];
}

export function importOsmToRoadNetwork(extract: RawOsmExtract): RoadNetworkData {
  const osmNodes = new Map<number, RawOsmNode>();
  const osmWays: RawOsmWay[] = [];

  for (const el of extract.elements) {
    if (el.type === 'node') osmNodes.set(el.id, el);
    else if (el.type === 'way' && el.nodes.length >= 2 && el.tags?.highway) osmWays.push(el);
  }

  const originLat = extract.bounds
    ? (extract.bounds.minlat + extract.bounds.maxlat) * 0.5
    : -31.4284;
  const originLon = extract.bounds
    ? (extract.bounds.minlon + extract.bounds.maxlon) * 0.5
    : -64.185;

  const projected = new Map<number, Vec2>();
  for (const [id, n] of osmNodes) {
    projected.set(id, projectLatLon(n.lat, n.lon, originLat, originLon));
  }

  // Count distinct way memberships per OSM node to find topological junctions
  const nodeWayCount = new Map<number, number>();
  const endpointNodes = new Set<number>();
  const signalOsmPositions: Vec2[] = [];

  for (const w of osmWays) {
    endpointNodes.add(w.nodes[0]);
    endpointNodes.add(w.nodes[w.nodes.length - 1]);
    const seen = new Set<number>();
    for (const nid of w.nodes) {
      if (!seen.has(nid)) {
        seen.add(nid);
        nodeWayCount.set(nid, (nodeWayCount.get(nid) ?? 0) + 1);
      }
    }
  }

  for (const n of osmNodes.values()) {
    if (n.tags?.highway === 'traffic_signals') {
      const p = projected.get(n.id);
      if (p) signalOsmPositions.push(p);
    }
  }

  // Topological anchor nodes: endpoints, shared nodes across >=2 ways, or explicit traffic signals
  const anchorOsmNodeIds = new Set<number>();
  const explicitSignalOsmIds = new Set<number>();
  for (const [nid, count] of nodeWayCount) {
    const rawNode = osmNodes.get(nid);
    const isSignal = rawNode?.tags?.highway === 'traffic_signals';
    if (isSignal) explicitSignalOsmIds.add(nid);
    if (count >= 2 || endpointNodes.has(nid) || isSignal) {
      anchorOsmNodeIds.add(nid);
    }
  }

  // Map (osmNodeId, layer) -> internal RoadNode so grade-separated layers never merge
  const nodeByOsmLayer = new Map<string, RoadNode>();
  const explicitSignalNodeIds = new Set<number>();
  const nodes: RoadNode[] = [];
  let nextNodeId = 1;

  const getOrCreateNode = (
    pos: Vec2,
    layer: number,
    osmId?: number,
    control: NodeControlType = 'uncontrolled'
  ): RoadNode => {
    if (osmId !== undefined) {
      const key = `${osmId}:${layer}`;
      const existing = nodeByOsmLayer.get(key);
      if (existing) return existing;
      const node: RoadNode = {
        id: nextNodeId++,
        x: pos.x,
        y: pos.y,
        control,
        layer,
        isPortal: false,
      };
      nodeByOsmLayer.set(key, node);
      if (explicitSignalOsmIds.has(osmId)) explicitSignalNodeIds.add(node.id);
      nodes.push(node);
      return node;
    }
    const node: RoadNode = {
      id: nextNodeId++,
      x: pos.x,
      y: pos.y,
      control,
      layer,
      isPortal: false,
    };
    nodes.push(node);
    return node;
  };

  const segments: RoadSegment[] = [];
  let nextSegmentId = 1;

  for (const w of osmWays) {
    const tags = w.tags ?? {};
    const highway = tags.highway ?? 'residential';
    const isRoundabout = tags.junction === 'roundabout' || tags.junction === 'circular';
    const layer = tags.layer ? parseInt(tags.layer, 10) || 0 : tags.tunnel === 'yes' ? -1 : 0;
    const speedLimit = parseSpeedMps(tags, highway, isRoundabout);
    const highwayClass = parseHighwayClass(highway, isRoundabout, layer);
    const { forwardLanes, backwardLanes } = parseLanesAndOneway(tags, highway, isRoundabout);
    const name = tags.name || (isRoundabout ? 'Rotonda Plaza España' : 'Calle s/n');

    // Break way into sub-chains between anchor nodes
    let chainStart = 0;
    for (let i = 1; i < w.nodes.length; i++) {
      const nid = w.nodes[i];
      const isLast = i === w.nodes.length - 1;
      if (!anchorOsmNodeIds.has(nid) && !isLast) continue;

      const subOsmIds = w.nodes.slice(chainStart, i + 1);
      const pts: Vec2[] = [];
      for (const id of subOsmIds) {
        const p = projected.get(id);
        if (p) pts.push(p);
      }

      if (pts.length >= 2) {
        const chunks = subdividePolylineChunks(pts);
        for (let c = 0; c < chunks.length; c++) {
          const chunk = chunks[c];
          const firstOsmId = c === 0 ? subOsmIds[0] : undefined;
          const lastOsmId = c === chunks.length - 1 ? subOsmIds[subOsmIds.length - 1] : undefined;

          const startNode = getOrCreateNode(chunk[0], layer, firstOsmId);
          const endNode = getOrCreateNode(chunk[chunk.length - 1], layer, lastOsmId);
          if (startNode.id === endNode.id) continue;

          const bez = fitCubicBezierToPolyline(chunk);
          // Snap exact endpoints to node coords
          bez.p0 = { x: startNode.x, y: startNode.y };
          bez.p3 = { x: endNode.x, y: endNode.y };

          segments.push({
            id: nextSegmentId++,
            name,
            startNodeId: startNode.id,
            endNodeId: endNode.id,
            p0: bez.p0,
            p1: bez.p1,
            p2: bez.p2,
            p3: bez.p3,
            forwardLanes: forwardLanes.map((l) => ({ ...l })),
            backwardLanes: backwardLanes.map((l) => ({ ...l })),
            speedLimit,
            highwayClass,
            isRoundabout,
            layer,
            laneWidth: 3.2,
          });
        }
      }
      chainStart = i;
    }
  }

  // Assign node controls: roundabout > signal > yield > uncontrolled, and detect boundary portals
  const nodeDegree = new Map<number, number>();
  const nodeTouchesRoundabout = new Set<number>();
  const nodeTouchesPrimaryOrSecondary = new Map<number, number>();

  for (const s of segments) {
    nodeDegree.set(s.startNodeId, (nodeDegree.get(s.startNodeId) ?? 0) + 1);
    nodeDegree.set(s.endNodeId, (nodeDegree.get(s.endNodeId) ?? 0) + 1);
    if (s.isRoundabout) {
      nodeTouchesRoundabout.add(s.startNodeId);
      nodeTouchesRoundabout.add(s.endNodeId);
    }
    if (s.highwayClass === 'primary' || s.highwayClass === 'secondary') {
      nodeTouchesPrimaryOrSecondary.set(
        s.startNodeId,
        (nodeTouchesPrimaryOrSecondary.get(s.startNodeId) ?? 0) + 1
      );
      nodeTouchesPrimaryOrSecondary.set(
        s.endNodeId,
        (nodeTouchesPrimaryOrSecondary.get(s.endNodeId) ?? 0) + 1
      );
    }
  }

  // Compute bounding box in projected meters to identify edge portals
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.x > maxX) maxX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.y > maxY) maxY = n.y;
  }

  for (const n of nodes) {
    const deg = nodeDegree.get(n.id) ?? 0;
    const nearEdge =
      n.x - minX < 45 || maxX - n.x < 45 || n.y - minY < 45 || maxY - n.y < 45;
    if (deg === 1 || (deg <= 2 && nearEdge)) {
      n.isPortal = true;
    }

    // Explicit OSM traffic_signals take priority even on roundabout nodes (like Plaza España!)
    if (explicitSignalNodeIds.has(n.id) && n.layer === 0) {
      n.control = 'signal';
      continue;
    }

    if (nodeTouchesRoundabout.has(n.id)) {
      n.control = 'roundabout';
      continue;
    }

    if (deg >= 3 && n.layer === 0) {
      const nearOsmSignal = signalOsmPositions.some(
        (sp) => Math.hypot(sp.x - n.x, sp.y - n.y) < 30
      );
      const majorApproaches = nodeTouchesPrimaryOrSecondary.get(n.id) ?? 0;
      if (nearOsmSignal || (majorApproaches >= 3 && deg >= 3)) {
        n.control = 'signal';
      } else if (majorApproaches >= 1) {
        n.control = 'yield';
      }
    }
  }

  return {
    originLat,
    originLon,
    nextNodeId,
    nextSegmentId,
    nodes,
    segments,
    turnOverrides: {},
  };
}
