import type {
  BenchmarkSnapshot,
  EditorTool,
  NodeControlType,
  RoadNode,
  RoadSegment,
  SimTelemetry,
} from '../../packages/sim-core/types.ts';
import type { Camera } from '../render/camera.ts';
import type { GraphSyncPayload, WorkerRequest } from '../worker/simWorker.ts';
import type { EditorController } from './editorController.ts';

const TOOLS: Array<{ id: EditorTool; key: string; label: string; hint: string }> = [
  { id: 'inspect', key: '1', label: 'Inspect', hint: 'Select roads/junctions or drag empty map to pan' },
  { id: 'draw_road', key: '2', label: 'Draw Road', hint: 'Click start -> (optional curve point) -> end node' },
  { id: 'curve_node', key: '3', label: 'Move / Curve', hint: 'Drag nodes or Bezier handles (P1/P2) to reshape' },
  { id: 'split_road', key: '4', label: 'Split', hint: 'Click any road segment to insert an intersection node' },
  { id: 'lane_connector', key: '5', label: 'Lanes', hint: 'Click junction -> orange incoming lane -> blue outgoing lane' },
  { id: 'signal_editor', key: '6', label: 'Signals', hint: 'Click junction to toggle Signal/Yield/Roundabout & timings' },
  { id: 'bulldoze', key: '7', label: 'Bulldoze', hint: 'Click road or junction to demolish live' },
];

export class HudController {
  private running = true;
  private speed = 1;
  private lastGraph: GraphSyncPayload | null = null;
  private abResult: { baseline: BenchmarkSnapshot; proposed: BenchmarkSnapshot } | null = null;
  private abLoading = false;

  constructor(
    private root: HTMLElement,
    private editor: EditorController,
    private camera: Camera,
    private postToWorker: (req: WorkerRequest) => void
  ) {
    this.renderShell();
  }

  public setGraph(data: GraphSyncPayload): void {
    this.lastGraph = data;
    this.renderInspector();
  }

  public updateTelemetry(tel: SimTelemetry): void {
    const el = (id: string) => this.root.querySelector<HTMLElement>(`#${id}`);
    const set = (id: string, val: string) => {
      const node = el(id);
      if (node) node.textContent = val;
    };
    set('kpi-active', String(tel.activeVehicles));
    set('kpi-trips', String(tel.completedTrips));
    set('kpi-avg-trip', tel.avgTripTimeSec > 0 ? `${tel.avgTripTimeSec.toFixed(1)}s` : '—');
    set('kpi-avg-wait', tel.avgWaitSec > 0 ? `${tel.avgWaitSec.toFixed(1)}s` : '—');
    set('kpi-throughput', `${tel.throughputPerMin.toFixed(0)}/m`);
    set('kpi-gridlock', String(tel.gridlockCount));
    set('kpi-reroutes', String(tel.rerouteCount));
    set('kpi-simtime', `${Math.floor(tel.simTime)}s`);
  }

  public showAbBenchmark(baseline: BenchmarkSnapshot, proposed: BenchmarkSnapshot): void {
    this.abLoading = false;
    this.abResult = { baseline, proposed };
    this.renderAbModal();
  }

  public refreshToolAndInspector(): void {
    const buttons = this.root.querySelectorAll<HTMLButtonElement>('[data-tool]');
    buttons.forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === this.editor.tool);
    });
    const activeTool = TOOLS.find((t) => t.id === this.editor.tool);
    const hintEl = this.root.querySelector<HTMLElement>('#tool-hint');
    if (hintEl && activeTool) hintEl.textContent = activeTool.hint;
    this.renderInspector();
  }

  private renderShell(): void {
    this.root.innerHTML = `
      <header class="topbar">
        <div class="brand">
          <span class="badge-city">CÓRDOBA · AR</span>
          <h1>TrafficFixer</h1>
          <span class="subtitle">Plaza España · Editable Microsim</span>
        </div>

        <div class="sim-controls">
          <button id="btn-play" class="pill primary">Pause</button>
          <div class="seg-group" id="speed-group">
            <button data-speed="1" class="seg active">1x</button>
            <button data-speed="2" class="seg">2x</button>
            <button data-speed="4" class="seg">4x</button>
            <button data-speed="8" class="seg">8x</button>
          </div>
          <label class="slider-wrap" title="Traffic spawn demand">
            <span>Demand</span>
            <input id="demand-slider" type="range" min="0.5" max="8" step="0.5" value="3.4" />
            <strong id="demand-val">3.4/s</strong>
          </label>
          <button id="btn-heatmap" class="pill">Heatmap</button>
          <button id="btn-zoom-overview" class="pill">Overview</button>
          <button id="btn-zoom-closeup" class="pill">Junction Zoom</button>
        </div>

        <div class="ab-actions">
          <button id="btn-ab" class="pill accent">A/B Test vs Baseline</button>
          <button id="btn-reset-city" class="pill danger">Restore Real Córdoba</button>
        </div>
      </header>

      <aside class="panel-right">
        <section class="card telemetry-card">
          <div class="card-head">
            <span>Live Telemetry</span>
            <span id="kpi-simtime" class="mono muted">0s</span>
          </div>
          <div class="kpi-grid">
            <div class="kpi"><span>Active</span><strong id="kpi-active">0</strong></div>
            <div class="kpi"><span>Throughput</span><strong id="kpi-throughput">0/m</strong></div>
            <div class="kpi"><span>Avg Trip</span><strong id="kpi-avg-trip">—</strong></div>
            <div class="kpi"><span>Avg Wait</span><strong id="kpi-avg-wait">—</strong></div>
            <div class="kpi"><span>Completed</span><strong id="kpi-trips">0</strong></div>
            <div class="kpi"><span>Gridlocked</span><strong id="kpi-gridlock">0</strong></div>
            <div class="kpi"><span>Reroutes</span><strong id="kpi-reroutes">0</strong></div>
          </div>
        </section>

        <section class="card inspector-card" id="inspector-card"></section>
      </aside>

      <footer class="dock-wrap">
        <div id="tool-hint" class="tool-hint">Select roads/junctions or drag empty map to pan</div>
        <nav class="tool-dock">
          ${TOOLS.map(
            (t) =>
              `<button class="tool-btn ${t.id === this.editor.tool ? 'active' : ''}" data-tool="${t.id}">
                <span class="kbd">${t.key}</span>
                <span>${t.label}</span>
              </button>`
          ).join('')}
        </nav>
      </footer>

      <div id="ab-modal-root"></div>
    `;

    this.root.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.editor.setTool(btn.dataset.tool as EditorTool);
      });
    });

    const playBtn = this.root.querySelector<HTMLButtonElement>('#btn-play')!;
    playBtn.addEventListener('click', () => {
      this.running = !this.running;
      playBtn.textContent = this.running ? 'Pause' : 'Play';
      this.postToWorker({
        type: 'set_running',
        running: this.running,
        speedMultiplier: this.speed,
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>('#speed-group [data-speed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.speed = Number(btn.dataset.speed);
        this.root
          .querySelectorAll('#speed-group [data-speed]')
          .forEach((b) => b.classList.toggle('active', b === btn));
        this.postToWorker({
          type: 'set_running',
          running: this.running,
          speedMultiplier: this.speed,
        });
      });
    });

    const demandSlider = this.root.querySelector<HTMLInputElement>('#demand-slider')!;
    const demandVal = this.root.querySelector<HTMLElement>('#demand-val')!;
    demandSlider.addEventListener('input', () => {
      const v = parseFloat(demandSlider.value);
      demandVal.textContent = `${v.toFixed(1)}/s`;
      this.postToWorker({ type: 'set_demand', demandRatePerSec: v });
    });

    const heatmapBtn = this.root.querySelector<HTMLButtonElement>('#btn-heatmap')!;
    heatmapBtn.addEventListener('click', () => {
      this.editor.showHeatmap = !this.editor.showHeatmap;
      heatmapBtn.classList.toggle('active', this.editor.showHeatmap);
    });

    this.root.querySelector('#btn-zoom-overview')!.addEventListener('click', () => {
      this.camera.focusOn(0, 0, 1.35);
    });
    this.root.querySelector('#btn-zoom-closeup')!.addEventListener('click', () => {
      this.camera.focusOn(0, 0, 4.8);
    });

    this.root.querySelector('#btn-ab')!.addEventListener('click', () => {
      this.abLoading = true;
      this.renderAbModal();
      this.postToWorker({ type: 'run_ab_benchmark', durationSec: 120 });
    });

    this.root.querySelector('#btn-reset-city')!.addEventListener('click', () => {
      this.postToWorker({ type: 'restore_baseline' });
    });

    this.renderInspector();
  }

  private renderInspector(): void {
    const container = this.root.querySelector<HTMLElement>('#inspector-card');
    if (!container) return;

    if (this.editor.tool === 'draw_road') {
      const ds = this.editor.drawSettings;
      container.innerHTML = `
        <div class="card-head"><span>New Road Spec</span></div>
        <div class="form-stack">
          <label>Forward Lanes
            <input id="ds-fwd" type="number" min="0" max="4" value="${ds.forwardCount}" />
          </label>
          <label>Backward Lanes
            <input id="ds-bwd" type="number" min="0" max="4" value="${ds.backwardCount}" />
          </label>
          <label>Speed Limit (km/h)
            <input id="ds-spd" type="number" min="20" max="90" step="10" value="${ds.speedKmh}" />
          </label>
          <label class="row-check">
            <input id="ds-bus" type="checkbox" ${ds.busLane ? 'checked' : ''} />
            <span>Curb Bus-Only Lane</span>
          </label>
          <label class="row-check">
            <input id="ds-curved" type="checkbox" ${ds.curved ? 'checked' : ''} />
            <span>3-Click Curved Mode</span>
          </label>
        </div>
      `;
      container.querySelector<HTMLInputElement>('#ds-fwd')!.onchange = (e) => {
        ds.forwardCount = Math.max(0, Math.min(4, Number((e.target as HTMLInputElement).value)));
      };
      container.querySelector<HTMLInputElement>('#ds-bwd')!.onchange = (e) => {
        ds.backwardCount = Math.max(0, Math.min(4, Number((e.target as HTMLInputElement).value)));
      };
      container.querySelector<HTMLInputElement>('#ds-spd')!.onchange = (e) => {
        ds.speedKmh = Math.max(20, Math.min(90, Number((e.target as HTMLInputElement).value)));
      };
      container.querySelector<HTMLInputElement>('#ds-bus')!.onchange = (e) => {
        ds.busLane = (e.target as HTMLInputElement).checked;
      };
      container.querySelector<HTMLInputElement>('#ds-curved')!.onchange = (e) => {
        ds.curved = (e.target as HTMLInputElement).checked;
      };
      return;
    }

    if (!this.lastGraph) {
      container.innerHTML = `<div class="muted">Loading Córdoba OSM network...</div>`;
      return;
    }

    const net = this.lastGraph.network;

    if (this.editor.selectedNodeId !== null) {
      const node = net.nodes.find((n) => n.id === this.editor.selectedNodeId);
      if (node) {
        this.renderNodeInspector(container, node);
        return;
      }
    }

    if (this.editor.selectedSegmentId !== null) {
      const seg = net.segments.find((s) => s.id === this.editor.selectedSegmentId);
      if (seg) {
        this.renderSegmentInspector(container, seg);
        return;
      }
    }

    container.innerHTML = `
      <div class="card-head"><span>Plaza España · Network</span></div>
      <p class="muted small">
        Click any street or intersection to edit lanes, flip one-way, tweak signal phases,
        drop in a roundabout, or draw bypasses.
      </p>
      <div class="mini-stats">
        <div><span>Nodes</span><strong>${net.nodes.length}</strong></div>
        <div><span>Segments</span><strong>${net.segments.length}</strong></div>
        <div><span>Lanes</span><strong>${this.lastGraph.lanes.length}</strong></div>
      </div>
    `;
  }

  private renderNodeInspector(container: HTMLElement, node: RoadNode): void {
    const incident = this.lastGraph!.network.segments.filter(
      (s) => s.startNodeId === node.id || s.endNodeId === node.id
    );
    const plan = node.signalPlan;

    container.innerHTML = `
      <div class="card-head">
        <span>Junction #${node.id}</span>
        <span class="tag">${node.control}</span>
      </div>
      <div class="form-stack">
        <label>Control Type
          <select id="node-ctrl">
            <option value="uncontrolled" ${node.control === 'uncontrolled' ? 'selected' : ''}>Uncontrolled</option>
            <option value="yield" ${node.control === 'yield' ? 'selected' : ''}>Yield / Priority</option>
            <option value="signal" ${node.control === 'signal' ? 'selected' : ''}>Traffic Signal</option>
            <option value="roundabout" ${node.control === 'roundabout' ? 'selected' : ''}>Roundabout Node</option>
          </select>
        </label>
        ${
          plan
            ? `
          <label class="row-check">
            <input id="sig-actuated" type="checkbox" ${plan.actuated ? 'checked' : ''} />
            <span>Actuated (Queue-Adaptive)</span>
          </label>
          <div class="phases-list">
            ${plan.phases
              .map(
                (p, idx) => `
              <div class="phase-row">
                <span>${p.id} (${p.greenSegmentIds.length} appr.)</span>
                <input data-phase-idx="${idx}" type="number" min="6" max="60" value="${p.durationSec}" />s
              </div>`
              )
              .join('')}
          </div>`
            : ''
        }
        ${
          incident.length >= 3 && node.control !== 'roundabout'
            ? `<button id="btn-make-roundabout" class="pill accent full">Convert to 2-Lane Roundabout</button>`
            : ''
        }
        <button id="btn-del-node" class="pill danger full">Bulldoze Junction</button>
      </div>
    `;

    container.querySelector<HTMLSelectElement>('#node-ctrl')!.onchange = (e) => {
      const control = (e.target as HTMLSelectElement).value as NodeControlType;
      this.postToWorker({ type: 'edit_node_control', nodeId: node.id, control });
    };

    const actBox = container.querySelector<HTMLInputElement>('#sig-actuated');
    if (actBox && plan) {
      actBox.onchange = () => {
        const nextPlan = structuredClone(plan);
        nextPlan.actuated = actBox.checked;
        this.postToWorker({
          type: 'edit_node_control',
          nodeId: node.id,
          control: 'signal',
          signalPlan: nextPlan,
        });
      };
    }

    container.querySelectorAll<HTMLInputElement>('[data-phase-idx]').forEach((inp) => {
      inp.onchange = () => {
        if (!plan) return;
        const idx = Number(inp.dataset.phaseIdx);
        const nextPlan = structuredClone(plan);
        nextPlan.phases[idx].durationSec = Math.max(6, Math.min(60, Number(inp.value)));
        this.postToWorker({
          type: 'edit_node_control',
          nodeId: node.id,
          control: 'signal',
          signalPlan: nextPlan,
        });
      };
    });

    const rbBtn = container.querySelector<HTMLButtonElement>('#btn-make-roundabout');
    if (rbBtn) {
      rbBtn.onclick = () => {
        this.postToWorker({
          type: 'edit_convert_roundabout',
          nodeId: node.id,
          radiusMeters: 20,
          ringLanes: 2,
        });
      };
    }

    container.querySelector<HTMLButtonElement>('#btn-del-node')!.onclick = () => {
      this.postToWorker({ type: 'edit_bulldoze_node', nodeId: node.id });
    };
  }

  private renderSegmentInspector(container: HTMLElement, seg: RoadSegment): void {
    const kmh = Math.round(seg.speedLimit * 3.6);
    const hasBus =
      seg.forwardLanes.some((l) => l.role === 'bus') ||
      seg.backwardLanes.some((l) => l.role === 'bus');

    container.innerHTML = `
      <div class="card-head">
        <span>${seg.name}</span>
        <span class="tag">#${seg.id}</span>
      </div>
      <div class="form-stack">
        <label>Forward Lanes
          <input id="seg-fwd" type="number" min="0" max="5" value="${seg.forwardLanes.length}" />
        </label>
        <label>Backward Lanes
          <input id="seg-bwd" type="number" min="0" max="5" value="${seg.backwardLanes.length}" />
        </label>
        <label>Speed Limit (km/h)
          <input id="seg-spd" type="number" min="20" max="90" step="10" value="${kmh}" />
        </label>
        <label class="row-check">
          <input id="seg-bus" type="checkbox" ${hasBus ? 'checked' : ''} />
          <span>Dedicated Curb Bus Lane</span>
        </label>
        <button id="btn-flip-dir" class="pill full">Flip Direction</button>
        <button id="btn-del-seg" class="pill danger full">Bulldoze Segment</button>
      </div>
    `;

    const applyLanes = (fwdCount: number, bwdCount: number, bus: boolean) => {
      const make = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
          role: bus && i === n - 1 ? ('bus' as const) : ('general' as const),
        }));
      this.postToWorker({
        type: 'edit_update_segment',
        segmentId: seg.id,
        patch: { forwardLanes: make(fwdCount), backwardLanes: make(bwdCount) },
      });
    };

    const fwdInput = container.querySelector<HTMLInputElement>('#seg-fwd')!;
    const bwdInput = container.querySelector<HTMLInputElement>('#seg-bwd')!;
    const busInput = container.querySelector<HTMLInputElement>('#seg-bus')!;

    fwdInput.onchange = () =>
      applyLanes(Number(fwdInput.value), Number(bwdInput.value), busInput.checked);
    bwdInput.onchange = () =>
      applyLanes(Number(fwdInput.value), Number(bwdInput.value), busInput.checked);
    busInput.onchange = () =>
      applyLanes(Number(fwdInput.value), Number(bwdInput.value), busInput.checked);

    container.querySelector<HTMLInputElement>('#seg-spd')!.onchange = (e) => {
      const v = Number((e.target as HTMLInputElement).value);
      this.postToWorker({
        type: 'edit_update_segment',
        segmentId: seg.id,
        patch: { speedLimit: v / 3.6 },
      });
    };

    container.querySelector<HTMLButtonElement>('#btn-flip-dir')!.onclick = () => {
      this.postToWorker({
        type: 'edit_update_segment',
        segmentId: seg.id,
        patch: { reverseDirection: true },
      });
    };

    container.querySelector<HTMLButtonElement>('#btn-del-seg')!.onclick = () => {
      this.postToWorker({ type: 'edit_bulldoze_segment', segmentId: seg.id });
    };
  }

  private renderAbModal(): void {
    const modalRoot = this.root.querySelector<HTMLElement>('#ab-modal-root')!;
    if (this.abLoading) {
      modalRoot.innerHTML = `
        <div class="modal-backdrop">
          <div class="modal-card">
            <h3>Running 120s Deterministic Córdoba Rush-Hour A/B Test...</h3>
            <p class="muted">Simulating fixed-seed demand on Real Plaza España vs. your edited network.</p>
          </div>
        </div>
      `;
      return;
    }
    if (!this.abResult) {
      modalRoot.innerHTML = '';
      return;
    }

    const { baseline, proposed } = this.abResult;
    const pct = (a: number, b: number, lowerIsBetter = false) => {
      if (a <= 0.001) return '0%';
      const diff = ((b - a) / a) * 100;
      const good = lowerIsBetter ? diff < 0 : diff > 0;
      const cls = Math.abs(diff) < 1 ? 'neutral' : good ? 'good' : 'bad';
      return `<span class="delta ${cls}">${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%</span>`;
    };

    modalRoot.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="card-head">
            <h3>A/B Benchmark · 120s Identical Demand Seed</h3>
            <button id="ab-close" class="pill">Close</button>
          </div>
          <table class="ab-table">
            <thead>
              <tr><th>Metric</th><th>Real Plaza España</th><th>Your Redesign</th><th>Delta</th></tr>
            </thead>
            <tbody>
              <tr>
                <td>Completed Trips</td>
                <td>${baseline.completedTrips}</td>
                <td>${proposed.completedTrips}</td>
                <td>${pct(baseline.completedTrips, proposed.completedTrips)}</td>
              </tr>
              <tr>
                <td>Avg Trip Time</td>
                <td>${baseline.avgTripTimeSec.toFixed(1)}s</td>
                <td>${proposed.avgTripTimeSec.toFixed(1)}s</td>
                <td>${pct(baseline.avgTripTimeSec, proposed.avgTripTimeSec, true)}</td>
              </tr>
              <tr>
                <td>Avg Wait / Delay</td>
                <td>${baseline.avgWaitSec.toFixed(1)}s</td>
                <td>${proposed.avgWaitSec.toFixed(1)}s</td>
                <td>${pct(baseline.avgWaitSec, proposed.avgWaitSec, true)}</td>
              </tr>
              <tr>
                <td>Throughput</td>
                <td>${baseline.throughputPerMin.toFixed(0)}/min</td>
                <td>${proposed.throughputPerMin.toFixed(0)}/min</td>
                <td>${pct(baseline.throughputPerMin, proposed.throughputPerMin)}</td>
              </tr>
              <tr>
                <td>Gridlocked at End</td>
                <td>${baseline.gridlockCount}</td>
                <td>${proposed.gridlockCount}</td>
                <td>${pct(baseline.gridlockCount, proposed.gridlockCount, true)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;

    modalRoot.querySelector('#ab-close')!.addEventListener('click', () => {
      this.abResult = null;
      this.renderAbModal();
    });
  }
}
