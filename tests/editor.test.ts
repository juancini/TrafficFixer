import { describe, expect, it } from 'vitest';
import { addRoadSegment } from '../packages/sim-core/editor.ts';
import { SimEngine } from '../packages/sim-core/simEngine.ts';
import type { RoadNetworkData } from '../packages/sim-core/types.ts';

function buildCrossroadNetwork(): { net: RoadNetworkData; centerNodeId: number } {
  const net: RoadNetworkData = {
    originLat: -31.4284,
    originLon: -64.185,
    nextNodeId: 1,
    nextSegmentId: 1,
    nodes: [],
    segments: [],
    turnOverrides: {},
  };

  const w = addRoadSegment(net, { pos: { x: -150, y: 0 } }, { pos: { x: 0, y: 0 } }, {
    forwardLanes: [{ role: 'general' }, { role: 'general' }],
    backwardLanes: [{ role: 'general' }, { role: 'general' }],
  });
  const e = addRoadSegment(
    net,
    { nodeId: w.endNode.id, pos: { x: 0, y: 0 } },
    { pos: { x: 150, y: 0 } },
    {
      forwardLanes: [{ role: 'general' }, { role: 'general' }],
      backwardLanes: [{ role: 'general' }, { role: 'general' }],
    }
  );
  const s = addRoadSegment(
    net,
    { pos: { x: 0, y: -150 } },
    { nodeId: w.endNode.id, pos: { x: 0, y: 0 } },
    {
      forwardLanes: [{ role: 'general' }, { role: 'general' }],
      backwardLanes: [{ role: 'general' }, { role: 'general' }],
    }
  );
  const n = addRoadSegment(
    net,
    { nodeId: w.endNode.id, pos: { x: 0, y: 0 } },
    { pos: { x: 0, y: 150 } },
    {
      forwardLanes: [{ role: 'general' }, { role: 'general' }],
      backwardLanes: [{ role: 'general' }, { role: 'general' }],
    }
  );

  w.startNode.isPortal = true;
  e.endNode.isPortal = true;
  s.startNode.isPortal = true;
  n.endNode.isPortal = true;
  w.endNode.control = 'signal';

  return { net, centerNodeId: w.endNode.id };
}

describe('Live Node/Spline Editing & A/B Benchmark', () => {
  it('splits a segment mid-simulation and keeps unaffected traffic flowing', () => {
    const { net } = buildCrossroadNetwork();
    const sim = new SimEngine(net, { demandRatePerSec: 2.5 });
    for (let i = 0; i < 100; i++) sim.step(0.05);

    const beforeCount = sim.network.segments.length;
    const newNodeId = sim.editSplitSegment(net.segments[0].id, 0.5);
    expect(newNodeId).not.toBeNull();
    expect(sim.network.segments.length).toBe(beforeCount + 1);

    for (let i = 0; i < 60; i++) sim.step(0.05);
    expect(sim.getTelemetry().activeVehicles).toBeGreaterThan(0);
  });

  it('converts a 4-way junction into a roundabout and improves/runs A/B benchmark deterministically', () => {
    const { net, centerNodeId } = buildCrossroadNetwork();
    const sim = new SimEngine(net, { seed: 42, demandRatePerSec: 3.0 });

    const baselineA = SimEngine.runHeadlessBenchmark(sim.baselineNetwork, 'Base1', 60, { seed: 42 });
    const baselineB = SimEngine.runHeadlessBenchmark(sim.baselineNetwork, 'Base2', 60, { seed: 42 });
    expect(baselineA.completedTrips).toBe(baselineB.completedTrips);
    expect(baselineA.avgTripTimeSec).toBeCloseTo(baselineB.avgTripTimeSec, 5);

    const ok = sim.editConvertNodeToRoundabout(centerNodeId, 22, 2);
    expect(ok).toBe(true);
    expect(sim.network.segments.filter((s) => s.isRoundabout).length).toBe(4);

    const proposed = SimEngine.runHeadlessBenchmark(sim.network, 'Roundabout', 60, { seed: 42 });
    expect(proposed.completedTrips).toBeGreaterThan(0);
  });

  it('bulldozes segments cleanly without crashing active simulation', () => {
    const { net } = buildCrossroadNetwork();
    const sim = new SimEngine(net, { demandRatePerSec: 2.0 });
    for (let i = 0; i < 80; i++) sim.step(0.05);

    const segToRemove = sim.network.segments[1].id;
    expect(sim.editBulldozeSegment(segToRemove)).toBe(true);

    for (let i = 0; i < 80; i++) sim.step(0.05);
    expect(sim.network.segments.some((s) => s.id === segToRemove)).toBe(false);
  });
});
