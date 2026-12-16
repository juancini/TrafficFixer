import { evalCubicBezier } from '../../packages/sim-core/math.ts';
import type { PackedSignalSnapshot } from '../../packages/sim-core/snapshot.ts';
import { VEHICLE_STRIDE } from '../../packages/sim-core/snapshot.ts';
import type {
  EditorTool,
  RoadNetworkData,
  RoadNode,
  RoadSegment,
  SimTelemetry,
  Vec2,
} from '../../packages/sim-core/types.ts';
import type { GraphSyncPayload, RenderLaneGeometry } from '../worker/simWorker.ts';
import type { Camera } from './camera.ts';

export interface RenderOverlayState {
  tool: EditorTool;
  selectedNodeId: number | null;
  selectedSegmentId: number | null;
  hoveredNodeId: number | null;
  hoveredSegmentId: number | null;
  selectedConnectorLaneId: number | null;
  hoveredConnectorTargetLaneId: number | null;
  showHeatmap: boolean;
  drawPreview: {
    startPos: Vec2;
    viaPos?: Vec2 | null;
    endPos: Vec2;
    snappedEndNodeId?: number | null;
  } | null;
  splitPreviewPoint: Vec2 | null;
}

function congestionColor(speedRatio: number): string {
  // 1.0 = emerald freeflow, 0.5 = amber, 0.15 = crimson
  if (speedRatio >= 0.78) return '#22c55e';
  if (speedRatio >= 0.5) return '#eab308';
  if (speedRatio >= 0.25) return '#f97316';
  return '#ef4444';
}

export class CanvasRenderer {
  private ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not acquire 2D canvas context');
    this.ctx = ctx;
  }

  public render(
    camera: Camera,
    graphData: GraphSyncPayload | null,
    vehicles: Float32Array | null,
    signals: PackedSignalSnapshot[],
    telemetry: SimTelemetry | null,
    overlay: RenderOverlayState
  ): void {
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    const w = camera.width;
    const h = camera.height;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Dark CAD urban map background
    ctx.fillStyle = '#0d131d';
    ctx.fillRect(0, 0, w, h);

    this.drawGrid(camera, w, h);

    if (!graphData) {
      ctx.restore();
      return;
    }

    const net = graphData.network;
    const isCloseUp = camera.zoom >= 2.2;
    const isVeryClose = camera.zoom >= 4.2;

    // 1) Draw underground tunnel layer (-1) first, then surface layer (0+)
    const sortedSegs = [...net.segments].sort((a, b) => a.layer - b.layer);
    for (const seg of sortedSegs) {
      this.drawRoadCasing(camera, seg, telemetry, overlay, isCloseUp);
    }

    // 2) Draw junction aprons (nodes)
    for (const node of net.nodes) {
      this.drawJunctionApron(camera, node, net, overlay, isCloseUp);
    }

    // 3) Draw lane markings, bus lanes, street names
    if (isCloseUp) {
      this.drawLaneDetails(camera, graphData, net);
    }
    this.drawStreetLabels(camera, net, isCloseUp);

    // 4) Draw live traffic signal indicators
    if (isCloseUp) {
      this.drawSignalAspects(camera, net, signals);
    }

    // 5) Draw vehicles
    if (vehicles) {
      this.drawVehicles(camera, vehicles, isCloseUp);
    }

    // 6) Draw bottleneck pulsing halos in overview or heatmap mode
    if (overlay.showHeatmap || !isCloseUp) {
      this.drawBottleneckHalos(camera, net, telemetry);
    }

    // 7) Draw interactive editor overlays (Bezier handles, turn connectors, draw previews, bulldoze highlights)
    this.drawEditorOverlays(camera, graphData, overlay, isCloseUp, isVeryClose);

    ctx.restore();
  }

  private drawGrid(camera: Camera, w: number, h: number): void {
    const ctx = this.ctx;
    const stepMeters = camera.zoom > 4 ? 20 : camera.zoom > 1.5 ? 50 : 100;
    const topLeft = camera.screenToWorld(0, 0);
    const botRight = camera.screenToWorld(w, h);

    const startX = Math.floor(topLeft.x / stepMeters) * stepMeters;
    const endX = Math.ceil(botRight.x / stepMeters) * stepMeters;
    const startY = Math.floor(botRight.y / stepMeters) * stepMeters;
    const endY = Math.ceil(topLeft.y / stepMeters) * stepMeters;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = startX; x <= endX; x += stepMeters) {
      const s = camera.worldToScreen(x, 0);
      ctx.moveTo(s.x, 0);
      ctx.lineTo(s.x, h);
    }
    for (let y = startY; y <= endY; y += stepMeters) {
      const s = camera.worldToScreen(0, y);
      ctx.moveTo(0, s.y);
      ctx.lineTo(w, s.y);
    }
    ctx.stroke();
  }

  private drawRoadCasing(
    camera: Camera,
    seg: RoadSegment,
    telemetry: SimTelemetry | null,
    overlay: RenderOverlayState,
    isCloseUp: boolean
  ): void {
    const ctx = this.ctx;
    const totalLanes = seg.forwardLanes.length + seg.backwardLanes.length;
    const roadWidthPx = Math.max(3, totalLanes * seg.laneWidth * camera.zoom);

    const p0 = camera.worldToScreen(seg.p0.x, seg.p0.y);
    const p1 = camera.worldToScreen(seg.p1.x, seg.p1.y);
    const p2 = camera.worldToScreen(seg.p2.x, seg.p2.y);
    const p3 = camera.worldToScreen(seg.p3.x, seg.p3.y);

    const isSelected = overlay.selectedSegmentId === seg.id;
    const isHovered = overlay.hoveredSegmentId === seg.id;
    const isBulldozeHover = overlay.tool === 'bulldoze' && isHovered;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (seg.layer < 0) {
      ctx.globalAlpha = 0.45;
      ctx.setLineDash([8, 6]);
    }

    // Outer curb / selection highlight
    if (isSelected || isHovered) {
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
      ctx.strokeStyle = isBulldozeHover
        ? 'rgba(239, 68, 68, 0.85)'
        : isSelected
          ? '#38bdf8'
          : 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = roadWidthPx + 6;
      ctx.stroke();
    }

    // Asphalt body
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);

    if (overlay.showHeatmap || !isCloseUp) {
      const ratio = telemetry?.segmentCongestion[seg.id] ?? 1;
      ctx.strokeStyle = isBulldozeHover ? '#ef4444' : congestionColor(ratio);
      ctx.lineWidth = isCloseUp ? roadWidthPx : Math.max(2.5, roadWidthPx * 0.85);
      ctx.stroke();
    } else {
      ctx.strokeStyle = isBulldozeHover
        ? '#7f1d1d'
        : seg.layer < 0
          ? '#1e293b'
          : seg.highwayClass === 'primary' || seg.highwayClass === 'roundabout'
            ? '#273244'
            : '#1f2937';
      ctx.lineWidth = roadWidthPx;
      ctx.stroke();

      // Subtle curb outline
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = roadWidthPx + 1.2;
      ctx.globalCompositeOperation = 'destination-over';
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }

    // Center median line for 2-way roads in close-up
    if (isCloseUp && seg.forwardLanes.length > 0 && seg.backwardLanes.length > 0) {
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
      ctx.lineWidth = Math.max(1, 0.22 * camera.zoom);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawJunctionApron(
    camera: Camera,
    node: RoadNode,
    net: RoadNetworkData,
    overlay: RenderOverlayState,
    isCloseUp: boolean
  ): void {
    const incident = net.segments.filter(
      (s) => s.startNodeId === node.id || s.endNodeId === node.id
    );
    if (incident.length === 0) return;

    const maxLanes = Math.max(
      ...incident.map((s) => s.forwardLanes.length + s.backwardLanes.length)
    );
    const radiusPx = Math.max(3.5, maxLanes * 1.65 * camera.zoom);
    const sc = camera.worldToScreen(node.x, node.y);

    const isSelected = overlay.selectedNodeId === node.id;
    const isHovered = overlay.hoveredNodeId === node.id;
    const isBulldoze = overlay.tool === 'bulldoze' && isHovered;

    const ctx = this.ctx;
    ctx.save();

    if (incident.length >= 3 || isSelected || isHovered || overlay.tool !== 'inspect') {
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, isCloseUp ? radiusPx : Math.max(3, radiusPx * 0.7), 0, Math.PI * 2);
      ctx.fillStyle = isBulldoze
        ? 'rgba(239, 68, 68, 0.85)'
        : node.layer < 0
          ? 'rgba(30, 41, 59, 0.6)'
          : '#243041';
      ctx.fill();

      if (isSelected || isHovered) {
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = isBulldoze ? '#fca5a5' : '#38bdf8';
        ctx.stroke();
      }
    }

    // Control badge at junction center in close-up or when editing signals/connectors
    if (isCloseUp || overlay.tool === 'signal_editor' || overlay.tool === 'lane_connector') {
      if (node.control === 'signal') {
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, Math.max(3.5, Math.min(7, camera.zoom * 1.1)), 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#f59e0b';
        ctx.stroke();
      } else if (node.control === 'roundabout' && incident.length >= 3) {
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, Math.max(2.8, Math.min(5.5, camera.zoom * 0.8)), 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
      }
    }

    ctx.restore();
  }

  private drawLaneDetails(
    camera: Camera,
    graphData: GraphSyncPayload,
    net: RoadNetworkData
  ): void {
    const ctx = this.ctx;
    const segById = new Map<number, RoadSegment>();
    for (const s of net.segments) segById.set(s.id, s);

    ctx.save();
    for (const lane of graphData.lanes) {
      if (lane.points.length < 4) continue;
      if (lane.role === 'bus') {
        ctx.beginPath();
        for (let i = 0; i < lane.points.length; i += 2) {
          const p = camera.worldToScreen(lane.points[i], lane.points[i + 1]);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.28)';
        ctx.lineWidth = Math.max(2, 2.7 * camera.zoom);
        ctx.stroke();
      }

      // Subtle lane centerline ticks / directional guide when zoomed in
      if (camera.zoom >= 4.2) {
        ctx.beginPath();
        for (let i = 0; i < lane.points.length; i += 2) {
          const p = camera.worldToScreen(lane.points[i], lane.points[i + 1]);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.setLineDash([4, 6]);
        ctx.strokeStyle = 'rgba(203, 213, 225, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  private drawStreetLabels(
    camera: Camera,
    net: RoadNetworkData,
    isCloseUp: boolean
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = isCloseUp ? '600 11px Inter, system-ui, sans-serif' : '600 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const labeled = new Set<string>();
    for (const seg of net.segments) {
      if (!seg.name || seg.name === 'Calle s/n') continue;
      const chord = Math.hypot(seg.p3.x - seg.p0.x, seg.p3.y - seg.p0.y);
      if (chord < (isCloseUp ? 25 : 55)) continue;
      if (!isCloseUp && seg.highwayClass === 'residential') continue;
      if (!isCloseUp && labeled.has(seg.name)) continue;
      labeled.add(seg.name);

      const mid = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, 0.5);
      const sc = camera.worldToScreen(mid.x, mid.y);
      if (sc.x < -80 || sc.x > camera.width + 80 || sc.y < -40 || sc.y > camera.height + 40) {
        continue;
      }

      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      const tw = ctx.measureText(seg.name).width;
      ctx.fillRect(sc.x - tw * 0.5 - 4, sc.y - 8, tw + 8, 16);
      ctx.fillStyle = seg.isRoundabout ? '#7dd3fc' : 'rgba(226, 232, 240, 0.85)';
      ctx.fillText(seg.name, sc.x, sc.y);
    }
    ctx.restore();
  }

  private drawSignalAspects(
    camera: Camera,
    net: RoadNetworkData,
    signals: PackedSignalSnapshot[]
  ): void {
    const ctx = this.ctx;
    const nodeById = new Map<number, RoadNode>();
    for (const n of net.nodes) nodeById.set(n.id, n);
    const segById = new Map<number, RoadSegment>();
    for (const s of net.segments) segById.set(s.id, s);

    ctx.save();
    for (const sig of signals) {
      const node = nodeById.get(sig.nodeId);
      if (!node) continue;
      for (const app of sig.approaches) {
        const seg = segById.get(app.segmentId);
        if (!seg) continue;
        // Place stop-bar signal dot ~11m back along the incoming segment
        const isEnd = seg.endNodeId === node.id;
        const pt = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, isEnd ? 0.86 : 0.14);
        const sc = camera.worldToScreen(pt.x, pt.y);
        const r = Math.max(3, Math.min(5.5, camera.zoom * 0.75));
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, r, 0, Math.PI * 2);
        ctx.fillStyle =
          app.aspect === 'green' ? '#22c55e' : app.aspect === 'yellow' ? '#facc15' : '#ef4444';
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#090d16';
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  private drawVehicles(camera: Camera, vehicles: Float32Array, isCloseUp: boolean): void {
    const ctx = this.ctx;
    const count = Math.floor(vehicles.length / VEHICLE_STRIDE);

    ctx.save();
    for (let i = 0; i < count; i++) {
      const base = i * VEHICLE_STRIDE;
      const x = vehicles[base + 1];
      const y = vehicles[base + 2];
      const heading = vehicles[base + 3];
      const speed = vehicles[base + 4];
      const kind = vehicles[base + 5];
      const waitTime = vehicles[base + 6];

      const sc = camera.worldToScreen(x, y);
      if (sc.x < -30 || sc.x > camera.width + 30 || sc.y < -30 || sc.y > camera.height + 30) {
        continue;
      }

      const isBus = kind > 0.5;

      if (!isCloseUp) {
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, isBus ? 3.2 : 2.1, 0, Math.PI * 2);
        ctx.fillStyle = isBus
          ? '#38bdf8'
          : waitTime > 12
            ? '#ef4444'
            : speed < 2
              ? '#f59e0b'
              : '#f8fafc';
        ctx.fill();
        continue;
      }

      const lenPx = Math.max(5, (isBus ? 10.2 : 4.4) * camera.zoom);
      const widPx = Math.max(2.8, (isBus ? 2.5 : 2.0) * camera.zoom);

      ctx.save();
      ctx.translate(sc.x, sc.y);
      // World heading is CCW from +X; screen Y is inverted -> negate heading
      ctx.rotate(-heading);

      // Vehicle body
      ctx.fillStyle = isBus
        ? '#0ea5e9'
        : waitTime > 15
          ? '#fb7185'
          : speed < 1.5
            ? '#fbbf24'
            : '#e2e8f0';
      ctx.beginPath();
      ctx.roundRect(-lenPx * 0.5, -widPx * 0.5, lenPx, widPx, Math.min(3, widPx * 0.3));
      ctx.fill();

      // Brake lights when slow/stopped
      if (speed < 1.5 && camera.zoom >= 3.5) {
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-lenPx * 0.5, -widPx * 0.42, Math.max(1.5, lenPx * 0.12), widPx * 0.84);
      }

      // Windshield / headlights
      if (camera.zoom >= 4.0) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(lenPx * 0.14, -widPx * 0.36, lenPx * 0.18, widPx * 0.72);
      }

      ctx.restore();
    }
    ctx.restore();
  }

  private drawBottleneckHalos(
    camera: Camera,
    net: RoadNetworkData,
    telemetry: SimTelemetry | null
  ): void {
    if (!telemetry) return;
    const ctx = this.ctx;
    const nodeQueues = new Map<number, number>();
    for (const seg of net.segments) {
      const q = telemetry.segmentQueues[seg.id] ?? 0;
      if (q > 2) {
        nodeQueues.set(seg.endNodeId, (nodeQueues.get(seg.endNodeId) ?? 0) + q);
        nodeQueues.set(seg.startNodeId, (nodeQueues.get(seg.startNodeId) ?? 0) + q * 0.3);
      }
    }

    ctx.save();
    for (const node of net.nodes) {
      const q = nodeQueues.get(node.id) ?? 0;
      if (q < 3) continue;
      const sc = camera.worldToScreen(node.x, node.y);
      const r = Math.min(55, (10 + q * 2.2) * Math.sqrt(camera.zoom * 0.5));
      const grad = ctx.createRadialGradient(sc.x, sc.y, 2, sc.x, sc.y, r);
      grad.addColorStop(0, 'rgba(239, 68, 68, 0.42)');
      grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawEditorOverlays(
    camera: Camera,
    graphData: GraphSyncPayload,
    overlay: RenderOverlayState,
    isCloseUp: boolean,
    isVeryClose: boolean
  ): void {
    const ctx = this.ctx;
    const net = graphData.network;

    // 1) Curve / Move tool: show editable Bezier control handles on selected segment
    if ((overlay.tool === 'curve_node' || overlay.tool === 'inspect') && overlay.selectedSegmentId !== null) {
      const seg = net.segments.find((s) => s.id === overlay.selectedSegmentId);
      if (seg) {
        const p0 = camera.worldToScreen(seg.p0.x, seg.p0.y);
        const p1 = camera.worldToScreen(seg.p1.x, seg.p1.y);
        const p2 = camera.worldToScreen(seg.p2.x, seg.p2.y);
        const p3 = camera.worldToScreen(seg.p3.x, seg.p3.y);

        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.7)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.moveTo(p3.x, p3.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.stroke();
        ctx.setLineDash([]);

        for (const h of [p1, p2]) {
          ctx.beginPath();
          ctx.arc(h.x, h.y, 6, 0, Math.PI * 2);
          ctx.fillStyle = '#0ea5e9';
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 2) Draw Road preview
    if (overlay.drawPreview) {
      const dp = overlay.drawPreview;
      const a = camera.worldToScreen(dp.startPos.x, dp.startPos.y);
      const b = camera.worldToScreen(dp.endPos.x, dp.endPos.y);
      ctx.save();
      ctx.strokeStyle = dp.snappedEndNodeId ? '#22c55e' : '#38bdf8';
      ctx.lineWidth = Math.max(4, 6.4 * camera.zoom);
      ctx.globalAlpha = 0.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (dp.viaPos) {
        const v = camera.worldToScreen(dp.viaPos.x, dp.viaPos.y);
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(2 * v.x - 0.5 * (a.x + b.x), 2 * v.y - 0.5 * (a.y + b.y), b.x, b.y);
      } else {
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 3) Split Road preview marker
    if (overlay.tool === 'split_road' && overlay.splitPreviewPoint) {
      const sc = camera.worldToScreen(overlay.splitPreviewPoint.x, overlay.splitPreviewPoint.y);
      ctx.save();
      ctx.beginPath();
      ctx.arc(sc.x, sc.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#facc15';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
      ctx.restore();
    }

    // 4) Lane Connector (TM:PE) interactive turn splines & lane endpoints
    if (overlay.tool === 'lane_connector' && overlay.selectedNodeId !== null) {
      const nodeId = overlay.selectedNodeId;
      const nodeTurns = graphData.turns.filter((t) => t.nodeId === nodeId);

      // Draw all turns for selected node (highlighted if matching selectedConnectorLaneId)
      ctx.save();
      for (const turn of nodeTurns) {
        if (
          overlay.selectedConnectorLaneId !== null &&
          turn.fromLaneId !== overlay.selectedConnectorLaneId
        ) {
          continue;
        }
        if (turn.points.length < 4) continue;
        ctx.beginPath();
        for (let i = 0; i < turn.points.length; i += 2) {
          const p = camera.worldToScreen(turn.points[i], turn.points[i + 1]);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = turn.enabled
          ? turn.turnKind === 'left'
            ? '#38bdf8'
            : turn.turnKind === 'right'
              ? '#a855f7'
              : '#22c55e'
          : 'rgba(148, 163, 184, 0.25)';
        ctx.lineWidth = turn.enabled ? 3 : 1.5;
        if (!turn.enabled) ctx.setLineDash([4, 4]);
        else ctx.setLineDash([]);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // Draw clickable dots at incoming & outgoing lane tips around this node
      const incoming = graphData.lanes.filter((l) => l.toNodeId === nodeId);
      const outgoing = graphData.lanes.filter((l) => l.fromNodeId === nodeId);

      const drawLaneTip = (lane: RenderLaneGeometry, isIncoming: boolean) => {
        const idx = isIncoming ? lane.points.length - 2 : 0;
        const sc = camera.worldToScreen(lane.points[idx], lane.points[idx + 1]);
        const isSelected = overlay.selectedConnectorLaneId === lane.id;
        const isTarget = overlay.hoveredConnectorTargetLaneId === lane.id;
        ctx.beginPath();
        ctx.arc(sc.x, sc.y, isSelected || isTarget ? 7.5 : 5.5, 0, Math.PI * 2);
        ctx.fillStyle = isIncoming
          ? isSelected
            ? '#facc15'
            : '#f97316'
          : isTarget
            ? '#22c55e'
            : '#38bdf8';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#090d16';
        ctx.stroke();
      };

      for (const l of incoming) drawLaneTip(l, true);
      if (overlay.selectedConnectorLaneId !== null) {
        for (const l of outgoing) drawLaneTip(l, false);
      }
      ctx.restore();
    }

    void isCloseUp;
    void isVeryClose;
  }
}
