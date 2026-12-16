import { describe, expect, it } from 'vitest';
import { addRoadSegment } from '../packages/sim-core/editor.ts';
import { SimEngine } from '../packages/sim-core/simEngine.ts';
import type { RoadNetworkData } from '../packages/sim-core/types.ts';

function emptyNet(): RoadNetworkData {
  return {
    originLat: -31.4284,
    originLon: -64.185,
    nextNodeId: 1,
    nextSegmentId: 1,
    nodes: [],
    segments: [],
    turnOverrides: {},
  };
}

describe('Microsimulation Physics Invariants', () => {
  it('enforces IDM collision-free car-following behind a stopped leader', () => {
    const net = emptyNet();
    const { startNode, endNode } = addRoadSegment(
      net,
      { pos: { x: 0, y: 0 } },
      { pos: { x: 220, y: 0 } },
      {
        forwardLanes: [{ role: 'general' }],
        backwardLanes: [],
        speedLimit: 16,
      }
    );
    startNode.isPortal = true;
    endNode.isPortal = true;

    const sim = new SimEngine(net, { demandRatePerSec: 0, busShare: 0 });
    const laneId = sim.graph.lanes[0].id;

    const leader = sim.spawnVehicle(laneId, laneId, 'car')!;
    leader.s = 120;
    leader.speed = 0;
    leader.desiredSpeed = 0.01;

    const follower = sim.spawnVehicle(laneId, laneId, 'car')!;
    follower.s = 40;
    follower.speed = 15;
    follower.desiredSpeed = 15;

    for (let i = 0; i < 250; i++) {
      sim.step(0.05);
      // Keep leader parked
      leader.speed = 0;
      leader.accel = 0;
      const gap = leader.s - leader.length - follower.s;
      expect(gap).toBeGreaterThan(0.5);
    }

    expect(follower.speed).toBeLessThan(0.5);
  });

  it('stops vehicles at red signal and discharges queue when green turns on', () => {
    const net = emptyNet();
    const r1 = addRoadSegment(
      net,
      { pos: { x: -120, y: 0 } },
      { pos: { x: 0, y: 0 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );
    const r2 = addRoadSegment(
      net,
      { nodeId: r1.endNode.id, pos: { x: 0, y: 0 } },
      { pos: { x: 120, y: 0 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );
    // Cross street so signal gets 2 phases
    const r3 = addRoadSegment(
      net,
      { pos: { x: 0, y: -120 } },
      { nodeId: r1.endNode.id, pos: { x: 0, y: 0 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );
    addRoadSegment(
      net,
      { nodeId: r1.endNode.id, pos: { x: 0, y: 0 } },
      { pos: { x: 0, y: 120 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );

    r1.startNode.isPortal = true;
    r2.endNode.isPortal = true;
    r3.startNode.isPortal = true;

    r1.endNode.control = 'signal';
    r1.endNode.signalPlan = {
      phases: [
        { id: 'EW', greenSegmentIds: [r1.segment.id], durationSec: 12, minGreenSec: 12, maxGreenSec: 12 },
        { id: 'NS', greenSegmentIds: [r3.segment.id], durationSec: 12, minGreenSec: 12, maxGreenSec: 12 },
      ],
      yellowSec: 2,
      allRedSec: 1,
      actuated: false,
    };

    const sim = new SimEngine(net, { demandRatePerSec: 0, busShare: 0 });
    // Force phase 1 (NS green -> EW red!)
    const sigState = sim.signals.getState(r1.endNode.id)!;
    sigState.phaseIndex = 1;
    sigState.state = 'green';
    sigState.elapsedInState = 0;

    const startLane = sim.graph.lanesBySegmentDir.get(`${r1.segment.id}:1`)![0];
    const destLane = sim.graph.lanesBySegmentDir.get(`${r2.segment.id}:1`)![0];
    const car = sim.spawnVehicle(startLane.id, destLane.id, 'car')!;
    car.s = 70;
    car.speed = 11;

    // During red, car must stop before end of startLane
    for (let i = 0; i < 180; i++) {
      sim.step(0.05);
    }
    expect(car.onTurn).toBe(false);
    expect(car.laneId).toBe(startLane.id);
    expect(car.speed).toBeLessThan(0.5);

    // Advance past phase change into EW green -> car crosses intersection!
    for (let i = 0; i < 240; i++) {
      sim.step(0.05);
    }
    const crossed = car.laneId === destLane.id || sim.getTelemetry().completedTrips > 0;
    expect(crossed).toBe(true);
  });

  it('performs MOBIL lane change to pass a slow bus on a 2-lane street', () => {
    const net = emptyNet();
    const { startNode, endNode } = addRoadSegment(
      net,
      { pos: { x: 0, y: 0 } },
      { pos: { x: 300, y: 0 } },
      {
        forwardLanes: [{ role: 'general' }, { role: 'general' }],
        backwardLanes: [],
        speedLimit: 18,
      }
    );
    startNode.isPortal = true;
    endNode.isPortal = true;

    const sim = new SimEngine(net, { demandRatePerSec: 0, busShare: 0 });
    const lanes = sim.graph.lanesBySegmentDir.get(`${net.segments[0].id}:1`)!;

    const slowBus = sim.spawnVehicle(lanes[1].id, lanes[1].id, 'bus')!;
    slowBus.s = 90;
    slowBus.desiredSpeed = 4;
    slowBus.speed = 4;

    const fastCar = sim.spawnVehicle(lanes[1].id, lanes[1].id, 'car')!;
    fastCar.s = 40;
    fastCar.desiredSpeed = 17;
    fastCar.speed = 16;

    for (let i = 0; i < 80; i++) {
      sim.step(0.05);
    }

    expect(fastCar.laneId).toBe(lanes[0].id);
  });
});
