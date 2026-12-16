import { describe, expect, it } from 'vitest';
import { addRoadSegment } from '../packages/sim-core/editor.ts';
import { buildCompiledGraph } from '../packages/sim-core/graphBuilder.ts';
import { findLaneRoute } from '../packages/sim-core/router.ts';
import type { RoadNetworkData, RoadNode } from '../packages/sim-core/types.ts';

describe('Congestion-Aware Dynamic A* Router', () => {
  it('reroutes around congested branch onto faster alternate corridor', () => {
    const net: RoadNetworkData = {
      originLat: -31.4284,
      originLon: -64.185,
      nextNodeId: 1,
      nextSegmentId: 1,
      nodes: [],
      segments: [],
      turnOverrides: {},
    };

    const entry = addRoadSegment(net, { pos: { x: -100, y: 0 } }, { pos: { x: 0, y: 0 } }, {
      forwardLanes: [{ role: 'general' }],
      backwardLanes: [],
    });
    const branchA1 = addRoadSegment(
      net,
      { nodeId: entry.endNode.id, pos: { x: 0, y: 0 } },
      { pos: { x: 100, y: 60 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );
    const branchA2 = addRoadSegment(
      net,
      { nodeId: branchA1.endNode.id, pos: { x: 100, y: 60 } },
      { pos: { x: 200, y: 0 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );
    const branchB1 = addRoadSegment(
      net,
      { nodeId: entry.endNode.id, pos: { x: 0, y: 0 } },
      { pos: { x: 100, y: -70 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );
    addRoadSegment(
      net,
      { nodeId: branchB1.endNode.id, pos: { x: 100, y: -70 } },
      { nodeId: branchA2.endNode.id, pos: { x: 200, y: 0 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );
    const exit = addRoadSegment(
      net,
      { nodeId: branchA2.endNode.id, pos: { x: 200, y: 0 } },
      { pos: { x: 300, y: 0 } },
      { forwardLanes: [{ role: 'general' }], backwardLanes: [] }
    );

    const graph = buildCompiledGraph(net);
    const nodeById = new Map<number, RoadNode>(net.nodes.map((n) => [n.id, n]));

    const startLane = graph.lanesBySegmentDir.get(`${entry.segment.id}:1`)![0];
    const destLane = graph.lanesBySegmentDir.get(`${exit.segment.id}:1`)![0];
    const laneA1 = graph.lanesBySegmentDir.get(`${branchA1.segment.id}:1`)![0];
    const laneB1 = graph.lanesBySegmentDir.get(`${branchB1.segment.id}:1`)![0];

    const freeRoute = findLaneRoute(graph, nodeById, startLane.id, destLane.id, 'car')!;
    expect(freeRoute.laneIds).toContain(laneA1.id);

    // Simulate heavy jam on branch A
    laneA1.emaTravelTime = 180;
    const congestedRoute = findLaneRoute(graph, nodeById, startLane.id, destLane.id, 'car')!;
    expect(congestedRoute.laneIds).toContain(laneB1.id);
    expect(congestedRoute.laneIds).not.toContain(laneA1.id);
  });
});
