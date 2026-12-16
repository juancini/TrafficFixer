import type { ArcSample, RoadSegment, TravelDir, Vec2 } from './types.ts';

export function vec(x: number, y: number): Vec2 {
  return { x, y };
}

export function add(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function scale(a: Vec2, k: number): Vec2 {
  return { x: a.x * k, y: a.y * k };
}

export function dot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function cross(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function lenSq(a: Vec2): number {
  return a.x * a.x + a.y * a.y;
}

export function len(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function normalize(a: Vec2): Vec2 {
  const l = Math.hypot(a.x, a.y);
  if (l < 1e-9) return { x: 1, y: 0 };
  return { x: a.x / l, y: a.y / l };
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Right-hand unit normal for a unit tangent (tx, ty) in East=x, North=y coordinates. */
export function rightNormal(tx: number, ty: number): Vec2 {
  return { x: ty, y: -tx };
}

export function evalCubicBezier(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + ttt * p3.x,
    y: uuu * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + ttt * p3.y,
  };
}

export function evalCubicBezierTangent(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const u = 1 - t;
  const dx =
    3 * u * u * (p1.x - p0.x) +
    6 * u * t * (p2.x - p1.x) +
    3 * t * t * (p3.x - p2.x);
  const dy =
    3 * u * u * (p1.y - p0.y) +
    6 * u * t * (p2.y - p1.y) +
    3 * t * t * (p3.y - p2.y);
  const n = Math.hypot(dx, dy);
  if (n < 1e-7) {
    // Fallback to chord if degenerate handle
    return normalize(sub(p3, p0));
  }
  return { x: dx / n, y: dy / n };
}

/** De Casteljau split of cubic Bezier at parameter t in [0, 1]. */
export function splitCubicBezier(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number
): [readonly [Vec2, Vec2, Vec2, Vec2], readonly [Vec2, Vec2, Vec2, Vec2]] {
  const q0 = lerpVec(p0, p1, t);
  const q1 = lerpVec(p1, p2, t);
  const q2 = lerpVec(p2, p3, t);
  const r0 = lerpVec(q0, q1, t);
  const r1 = lerpVec(q1, q2, t);
  const s = lerpVec(r0, r1, t);
  return [
    [p0, q0, r0, s],
    [s, r1, q2, p3],
  ];
}

/**
 * Lateral offset along the segment's forward right-normal (East=x, North=y).
 * Right-hand drive (Argentina):
 * - Two-way road: centerline divides directions.
 *   Forward (dir=1): +((laneIdx + 0.5) * w)
 *   Backward (dir=-1): -((laneIdx + 0.5) * w)
 * - One-way road: centered around the road centerline.
 */
export function laneLateralOffset(segment: RoadSegment, dir: TravelDir, laneIndex: number): number {
  const w = segment.laneWidth;
  const fCount = segment.forwardLanes.length;
  const bCount = segment.backwardLanes.length;

  if (fCount > 0 && bCount > 0) {
    return dir === 1 ? (laneIndex + 0.5) * w : -(laneIndex + 0.5) * w;
  }
  if (dir === 1) {
    return (laneIndex - (fCount - 1) * 0.5) * w;
  }
  return ((bCount - 1) * 0.5 - laneIndex) * w;
}

export function buildBezierArcSamples(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  steps = 28,
  lateralOffset = 0,
  reverse = false,
  startTrimMeters = 0,
  endTrimMeters = 0
): { samples: ArcSample[]; length: number } {
  const raw: { x: number; y: number; tx: number; ty: number; s: number }[] = [];
  let accumS = 0;
  let prevX = 0;
  let prevY = 0;

  for (let i = 0; i <= steps; i++) {
    const rawT = i / steps;
    const t = reverse ? 1 - rawT : rawT;
    const base = evalCubicBezier(p0, p1, p2, p3, t);
    const baseTan = evalCubicBezierTangent(p0, p1, p2, p3, t);
    // Lateral offset is always measured wrt forward tangent (start->end)
    const rn = rightNormal(baseTan.x, baseTan.y);
    const x = base.x + rn.x * lateralOffset;
    const y = base.y + rn.y * lateralOffset;
    const tx = reverse ? -baseTan.x : baseTan.x;
    const ty = reverse ? -baseTan.y : baseTan.y;
    if (i > 0) {
      accumS += Math.hypot(x - prevX, y - prevY);
    }
    raw.push({ x, y, tx, ty, s: accumS });
    prevX = x;
    prevY = y;
  }

  const totalLen = accumS;
  const trimStart = clamp(startTrimMeters, 0, Math.max(0, totalLen - 3));
  const trimEnd = clamp(endTrimMeters, 0, Math.max(0, totalLen - trimStart - 2));
  const effectiveEnd = Math.max(trimStart + 1.5, totalLen - trimEnd);

  if (trimStart <= 1e-4 && trimEnd <= 1e-4) {
    return { samples: raw, length: totalLen };
  }

  const trimmed: ArcSample[] = [];
  const sampleAtRawS = (targetS: number): ArcSample => {
    for (let i = 1; i < raw.length; i++) {
      if (raw[i].s >= targetS || i === raw.length - 1) {
        const a = raw[i - 1];
        const b = raw[i];
        const span = Math.max(1e-6, b.s - a.s);
        const u = clamp((targetS - a.s) / span, 0, 1);
        const tan = normalize({ x: lerp(a.tx, b.tx, u), y: lerp(a.ty, b.ty, u) });
        return {
          s: targetS - trimStart,
          x: lerp(a.x, b.x, u),
          y: lerp(a.y, b.y, u),
          tx: tan.x,
          ty: tan.y,
        };
      }
    }
    const last = raw[raw.length - 1];
    return { s: 0, x: last.x, y: last.y, tx: last.tx, ty: last.ty };
  };

  trimmed.push(sampleAtRawS(trimStart));
  for (const pt of raw) {
    if (pt.s > trimStart + 0.05 && pt.s < effectiveEnd - 0.05) {
      trimmed.push({ s: pt.s - trimStart, x: pt.x, y: pt.y, tx: pt.tx, ty: pt.ty });
    }
  }
  trimmed.push(sampleAtRawS(effectiveEnd));

  // Recompute clean monotonic arc length on trimmed samples
  let finalLen = 0;
  trimmed[0].s = 0;
  for (let i = 1; i < trimmed.length; i++) {
    finalLen += Math.hypot(trimmed[i].x - trimmed[i - 1].x, trimmed[i].y - trimmed[i - 1].y);
    trimmed[i].s = finalLen;
  }

  return { samples: trimmed, length: Math.max(1.5, finalLen) };
}

export function sampleArc(
  samples: ArcSample[],
  s: number
): { x: number; y: number; tx: number; ty: number } {
  if (samples.length === 0) return { x: 0, y: 0, tx: 1, ty: 0 };
  if (s <= 0 || samples.length === 1) {
    const p = samples[0];
    return { x: p.x, y: p.y, tx: p.tx, ty: p.ty };
  }
  const last = samples[samples.length - 1];
  if (s >= last.s) {
    return { x: last.x, y: last.y, tx: last.tx, ty: last.ty };
  }

  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].s <= s) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(1e-6, b.s - a.s);
  const u = (s - a.s) / span;
  const tx = lerp(a.tx, b.tx, u);
  const ty = lerp(a.ty, b.ty, u);
  const n = Math.hypot(tx, ty) || 1;
  return {
    x: lerp(a.x, b.x, u),
    y: lerp(a.y, b.y, u),
    tx: tx / n,
    ty: ty / n,
  };
}

/** Nearest point on a polyline sample list; returns arc-length s and squared distance. */
export function nearestPointOnArc(
  samples: ArcSample[],
  px: number,
  py: number
): { s: number; tNorm: number; distSq: number; point: Vec2 } {
  if (samples.length === 0) {
    return { s: 0, tNorm: 0, distSq: Infinity, point: { x: 0, y: 0 } };
  }
  const total = samples[samples.length - 1].s || 1;
  let bestDistSq = Infinity;
  let bestS = 0;
  let bestPt: Vec2 = { x: samples[0].x, y: samples[0].y };

  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const segLenSq = vx * vx + vy * vy;
    let u = 0;
    if (segLenSq > 1e-8) {
      u = clamp(((px - a.x) * vx + (py - a.y) * vy) / segLenSq, 0, 1);
    }
    const qx = a.x + vx * u;
    const qy = a.y + vy * u;
    const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      bestS = lerp(a.s, b.s, u);
      bestPt = { x: qx, y: qy };
    }
  }
  return { s: bestS, tNorm: clamp(bestS / total, 0, 1), distSq: bestDistSq, point: bestPt };
}

/** Returns intersection parameters (u in [0,1] along AB, v in [0,1] along CD) if segments intersect. */
export function intersectLineSegments(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2
): { u: number; v: number; point: Vec2 } | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denom = rx * sy - ry * sx;
  if (Math.abs(denom) < 1e-7) return null;
  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const u = (qpx * sy - qpy * sx) / denom;
  const v = (qpx * ry - qpy * rx) / denom;
  if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
    return { u, v, point: { x: a.x + u * rx, y: a.y + u * ry } };
  }
  return null;
}

/** Deterministic Mulberry32 PRNG for reproducible traffic demand & tests. */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
