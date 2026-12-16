import type {
  CompiledGraph,
  RoadNode,
  SignalPlan,
  SignalRuntimeState,
} from './types.ts';

export class SignalControllerMap {
  private states = new Map<number, SignalRuntimeState>();

  syncWithNetwork(nodes: RoadNode[]): void {
    const valid = new Set<number>();
    for (const node of nodes) {
      if (node.control === 'signal' && node.signalPlan && node.signalPlan.phases.length > 0) {
        valid.add(node.id);
        const existing = this.states.get(node.id);
        if (!existing || existing.phaseIndex >= node.signalPlan.phases.length) {
          this.states.set(node.id, {
            phaseIndex: 0,
            state: 'green',
            elapsedInState: (node.id * 7) % Math.max(4, node.signalPlan.phases[0].durationSec),
          });
        }
      }
    }
    for (const id of this.states.keys()) {
      if (!valid.has(id)) this.states.delete(id);
    }
  }

  step(
    dt: number,
    nodes: RoadNode[],
    graph: CompiledGraph,
    laneQueueCounts: Map<number, number>
  ): void {
    for (const node of nodes) {
      if (node.control !== 'signal' || !node.signalPlan || node.signalPlan.phases.length === 0) {
        continue;
      }
      const plan = node.signalPlan;
      let rt = this.states.get(node.id);
      if (!rt) {
        rt = { phaseIndex: 0, state: 'green', elapsedInState: 0 };
        this.states.set(node.id, rt);
      }

      rt.elapsedInState += dt;
      const phase = plan.phases[rt.phaseIndex];

      if (rt.state === 'green') {
        let shouldAdvance = false;
        if (plan.phases.length <= 1) {
          shouldAdvance = false;
        } else if (!plan.actuated) {
          shouldAdvance = rt.elapsedInState >= phase.durationSec;
        } else {
          // Actuated controller: hold green while active phase has queue up to maxGreen,
          // or cut short after minGreen if current phase is empty and another phase has waiting cars.
          if (rt.elapsedInState >= phase.maxGreenSec) {
            shouldAdvance = true;
          } else if (rt.elapsedInState >= phase.minGreenSec) {
            const activeQueue = this.phaseQueueCount(node.id, phase.greenSegmentIds, graph, laneQueueCounts);
            const otherQueue = this.otherPhasesQueueCount(
              node.id,
              plan,
              rt.phaseIndex,
              graph,
              laneQueueCounts
            );
            if (activeQueue === 0 && otherQueue > 0) {
              shouldAdvance = true;
            } else if (rt.elapsedInState >= phase.durationSec && otherQueue > activeQueue * 1.5) {
              shouldAdvance = true;
            }
          }
        }

        if (shouldAdvance) {
          rt.state = 'yellow';
          rt.elapsedInState = 0;
        }
      } else if (rt.state === 'yellow') {
        if (rt.elapsedInState >= plan.yellowSec) {
          rt.state = 'all_red';
          rt.elapsedInState = 0;
        }
      } else {
        if (rt.elapsedInState >= plan.allRedSec) {
          rt.phaseIndex = (rt.phaseIndex + 1) % plan.phases.length;
          rt.state = 'green';
          rt.elapsedInState = 0;
        }
      }
    }
  }

  private phaseQueueCount(
    nodeId: number,
    greenSegmentIds: number[],
    graph: CompiledGraph,
    laneQueueCounts: Map<number, number>
  ): number {
    const greenSet = new Set(greenSegmentIds);
    const turns = graph.turnsByNodeId.get(nodeId) ?? [];
    const seenLanes = new Set<number>();
    let total = 0;
    for (const t of turns) {
      if (greenSet.has(t.fromSegmentId) && !seenLanes.has(t.fromLaneId)) {
        seenLanes.add(t.fromLaneId);
        total += laneQueueCounts.get(t.fromLaneId) ?? 0;
      }
    }
    return total;
  }

  private otherPhasesQueueCount(
    nodeId: number,
    plan: SignalPlan,
    currentIdx: number,
    graph: CompiledGraph,
    laneQueueCounts: Map<number, number>
  ): number {
    let total = 0;
    for (let i = 0; i < plan.phases.length; i++) {
      if (i === currentIdx) continue;
      total += this.phaseQueueCount(
        nodeId,
        plan.phases[i].greenSegmentIds,
        graph,
        laneQueueCounts
      );
    }
    return total;
  }

  getApproachAspect(node: RoadNode, fromSegmentId: number): 'green' | 'yellow' | 'red' {
    if (node.control !== 'signal' || !node.signalPlan || node.signalPlan.phases.length === 0) {
      return 'green';
    }
    const rt = this.states.get(node.id);
    if (!rt) return 'green';
    const phase = node.signalPlan.phases[rt.phaseIndex];
    if (!phase.greenSegmentIds.includes(fromSegmentId)) return 'red';
    if (rt.state === 'green') return 'green';
    if (rt.state === 'yellow') return 'yellow';
    return 'red';
  }

  getState(nodeId: number): SignalRuntimeState | undefined {
    return this.states.get(nodeId);
  }

  getAllStates(): Array<{ nodeId: number; state: SignalRuntimeState }> {
    const out: Array<{ nodeId: number; state: SignalRuntimeState }> = [];
    for (const [nodeId, state] of this.states) {
      out.push({ nodeId, state: { ...state } });
    }
    return out;
  }

  reset(): void {
    this.states.clear();
  }
}
