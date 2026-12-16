import type { SignalControllerMap } from './signals.ts';
import type { RoadNode, SignalRuntimeState, Vehicle } from './types.ts';

/**
 * Fixed-stride flat Float32Array encoding for vehicle state.
 * Stride = 7 floats per vehicle:
 * [0] id
 * [1] x (meters East)
 * [2] y (meters North)
 * [3] heading (radians)
 * [4] speed (m/s)
 * [5] kind (0 = car, 1 = bus)
 * [6] waitTime (seconds)
 */
export const VEHICLE_STRIDE = 7;

export function packVehiclesFloat32(vehicles: Vehicle[]): Float32Array {
  const buf = new Float32Array(vehicles.length * VEHICLE_STRIDE);
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    const base = i * VEHICLE_STRIDE;
    buf[base] = v.id;
    buf[base + 1] = v.x;
    buf[base + 2] = v.y;
    buf[base + 3] = v.heading;
    buf[base + 4] = v.speed;
    buf[base + 5] = v.kind === 'bus' ? 1 : 0;
    buf[base + 6] = v.waitTime;
  }
  return buf;
}

export interface PackedSignalSnapshot {
  nodeId: number;
  state: SignalRuntimeState;
  approaches: Array<{ segmentId: number; aspect: 'green' | 'yellow' | 'red' }>;
}

export function packSignalsSnapshot(
  nodes: RoadNode[],
  signals: SignalControllerMap
): PackedSignalSnapshot[] {
  const out: PackedSignalSnapshot[] = [];
  for (const n of nodes) {
    if (n.control !== 'signal' || !n.signalPlan) continue;
    const rt = signals.getState(n.id);
    if (!rt) continue;
    const allSegs = new Set<number>();
    for (const p of n.signalPlan.phases) {
      for (const sid of p.greenSegmentIds) allSegs.add(sid);
    }
    const approaches: Array<{ segmentId: number; aspect: 'green' | 'yellow' | 'red' }> = [];
    for (const sid of allSegs) {
      approaches.push({
        segmentId: sid,
        aspect: signals.getApproachAspect(n, sid),
      });
    }
    out.push({ nodeId: n.id, state: { ...rt }, approaches });
  }
  return out;
}
