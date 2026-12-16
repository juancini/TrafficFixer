import './ui/styles.css';
import type { PackedSignalSnapshot } from '../packages/sim-core/snapshot.ts';
import type { SimTelemetry } from '../packages/sim-core/types.ts';
import { Camera } from './render/camera.ts';
import { CanvasRenderer } from './render/canvasRenderer.ts';
import { EditorController } from './ui/editorController.ts';
import { HudController } from './ui/hud.ts';
import type { GraphSyncPayload, WorkerRequest, WorkerResponse } from './worker/simWorker.ts';

const canvas = document.getElementById('sim-canvas') as HTMLCanvasElement;
const hudRoot = document.getElementById('hud-root') as HTMLElement;

const camera = new Camera();
const renderer = new CanvasRenderer(canvas);

const worker = new Worker(new URL('./worker/simWorker.ts', import.meta.url), {
  type: 'module',
});

const postToWorker = (req: WorkerRequest) => worker.postMessage(req);

let hud: HudController;
const editor = new EditorController(canvas, camera, postToWorker, () => {
  hud?.refreshToolAndInspector();
});
hud = new HudController(hudRoot, editor, camera, postToWorker);

let latestGraph: GraphSyncPayload | null = null;
let latestVehicles: Float32Array | null = null;
let latestSignals: PackedSignalSnapshot[] = [];
let latestTelemetry: SimTelemetry | null = null;

worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
  const msg = ev.data;
  if (msg.type === 'graph_sync') {
    latestGraph = msg.payload;
    editor.setGraphData(msg.payload);
    hud.setGraph(msg.payload);
  } else if (msg.type === 'frame') {
    latestVehicles = msg.vehicles;
    latestSignals = msg.signals;
    latestTelemetry = msg.telemetry;
    hud.updateTelemetry(msg.telemetry);
  } else if (msg.type === 'ab_result') {
    hud.showAbBenchmark(msg.baseline, msg.proposed);
  }
};

function resizeCanvas(): void {
  const dpr = window.devicePixelRatio || 1;
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  camera.resize(w, h);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

// Keyboard shortcuts 1..7 for tools, Esc to cancel draw
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  const map: Record<string, Parameters<typeof editor.setTool>[0]> = {
    '1': 'inspect',
    '2': 'draw_road',
    '3': 'curve_node',
    '4': 'split_road',
    '5': 'lane_connector',
    '6': 'signal_editor',
    '7': 'bulldoze',
  };
  if (map[e.key]) {
    editor.setTool(map[e.key]);
  } else if (e.key === 'Escape') {
    editor.cancelActiveAction();
  }
});

function frameLoop(): void {
  renderer.render(
    camera,
    latestGraph,
    latestVehicles,
    latestSignals,
    latestTelemetry,
    editor.getOverlayState()
  );
  requestAnimationFrame(frameLoop);
}

postToWorker({ type: 'init' });
requestAnimationFrame(frameLoop);
