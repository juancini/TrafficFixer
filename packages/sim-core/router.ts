import type { CompiledGraph, RoadNode, VehicleKind } from './types.ts';

class MinHeap {
  private items: Array<{ id: number; f: number }> = [];

  get size(): number {
    return this.items.length;
  }

  push(id: number, f: number): void {
    this.items.push({ id, f });
    this.bubbleUp(this.items.length - 1);
  }

  pop(): number | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0].id;
    const end = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = end;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    const item = this.items[idx];
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = this.items[parentIdx];
      if (item.f >= parent.f) break;
      this.items[idx] = parent;
      idx = parentIdx;
    }
    this.items[idx] = item;
  }

  private sinkDown(idx: number): void {
    const len = this.items.length;
    const item = this.items[idx];
    while (true) {
      const left = (idx << 1) + 1;
      const right = left + 1;
      let smallest = idx;
      if (left < len && this.items[left].f < this.items[smallest].f) smallest = left;
      if (right < len && this.items[right].f < this.items[smallest].f) smallest = right;
      if (smallest === idx) break;
      this.items[idx] = this.items[smallest];
      idx = smallest;
    }
    this.items[idx] = item;
  }
}

/**
 * A* shortest-time route over compiled directed lanes (allowing free lateral lane-changes
 * along the same segment+direction with a small penalty so cars align early for turns).
 */
export function findLaneRoute(
  graph: CompiledGraph,
  nodeById: Map<number, RoadNode>,
  startLaneId: number,
  destLaneId: number,
  kind: VehicleKind,
  maxFreeflowSpeed = 18
): { laneIds: number[]; cost: number } | null {
  if (startLaneId === destLaneId) {
    return { laneIds: [startLaneId], cost: 0 };
  }

  const destLane = graph.laneById.get(destLaneId);
  const startLane = graph.laneById.get(startLaneId);
  if (!destLane || !startLane) return null;

  const destNode = nodeById.get(destLane.toNodeId);
  const destX = destNode?.x ?? 0;
  const destY = destNode?.y ?? 0;

  const heuristic = (laneId: number): number => {
    const l = graph.laneById.get(laneId);
    if (!l) return 0;
    const n = nodeById.get(l.toNodeId);
    if (!n) return 0;
    return Math.hypot(destX - n.x, destY - n.y) / maxFreeflowSpeed;
  };

  const gScore = new Map<number, number>();
  const cameFrom = new Map<number, number>();
  const closed = new Set<number>();
  const open = new MinHeap();

  gScore.set(startLaneId, 0);
  open.push(startLaneId, heuristic(startLaneId));

  while (open.size > 0) {
    const currentId = open.pop()!;
    if (currentId === destLaneId) {
      const path: number[] = [destLaneId];
      let cur = destLaneId;
      while (cameFrom.has(cur)) {
        cur = cameFrom.get(cur)!;
        path.push(cur);
      }
      path.reverse();
      return { laneIds: path, cost: gScore.get(destLaneId) ?? 0 };
    }

    if (closed.has(currentId)) continue;
    closed.add(currentId);

    const curLane = graph.laneById.get(currentId);
    if (!curLane) continue;
    const curG = gScore.get(currentId) ?? Infinity;

    // 1) Forward transitions through intersection turns
    for (const turnId of curLane.outgoingTurnIds) {
      const turn = graph.turnById.get(turnId);
      if (!turn || !turn.enabled) continue;
      const nextLane = graph.laneById.get(turn.toLaneId);
      if (!nextLane || closed.has(nextLane.id)) continue;

      // Cars avoid bus-only lanes unless forced as destination
      if (kind === 'car' && nextLane.role === 'bus' && nextLane.id !== destLaneId) {
        continue;
      }

      const signalPenalty =
        nodeById.get(turn.nodeId)?.control === 'signal' ? 4.5 : turn.turnKind === 'left' ? 1.5 : 0.4;
      const edgeCost = nextLane.emaTravelTime + turn.length / 8 + signalPenalty;
      const tentative = curG + edgeCost;

      if (tentative < (gScore.get(nextLane.id) ?? Infinity)) {
        cameFrom.set(nextLane.id, currentId);
        gScore.set(nextLane.id, tentative);
        open.push(nextLane.id, tentative + heuristic(nextLane.id));
      }
    }

    // 2) Lateral lane changes on the same segment+direction (small lane-change cost)
    const adjIds = [curLane.leftAdjLaneId, curLane.rightAdjLaneId];
    for (const adjId of adjIds) {
      if (adjId === null || closed.has(adjId)) continue;
      const adjLane = graph.laneById.get(adjId);
      if (!adjLane) continue;
      if (kind === 'car' && adjLane.role === 'bus' && adjLane.id !== destLaneId) continue;

      const tentative = curG + 1.2;
      if (tentative < (gScore.get(adjId) ?? Infinity)) {
        cameFrom.set(adjId, currentId);
        gScore.set(adjId, tentative);
        open.push(adjId, tentative + heuristic(adjId));
      }
    }
  }

  return null;
}

/**
 * Evaluates current remaining travel time of an existing route for hysteresis rerouting.
 */
export function estimateRouteRemainingCost(
  graph: CompiledGraph,
  routeLaneIds: number[],
  fromIndex: number
): number {
  let cost = 0;
  for (let i = fromIndex; i < routeLaneIds.length; i++) {
    const lane = graph.laneById.get(routeLaneIds[i]);
    if (!lane) return Infinity;
    cost += lane.emaTravelTime;
  }
  return cost;
}
