import { evalCubicBezier } from '../../packages/sim-core/math.ts';
import type {
  EditorTool,
  LaneSpec,
  RoadNetworkData,
  RoadNode,
  RoadSegment,
  Vec2,
} from '../../packages/sim-core/types.ts';
import type { Camera } from '../render/camera.ts';
import type { RenderOverlayState } from '../render/canvasRenderer.ts';
import type { GraphSyncPayload, WorkerRequest } from '../worker/simWorker.ts';

export interface DrawRoadSettings {
  forwardCount: number;
  backwardCount: number;
  busLane: boolean;
  speedKmh: number;
  curved: boolean;
}

export class EditorController {
  public tool: EditorTool = 'inspect';
  public selectedNodeId: number | null = null;
  public selectedSegmentId: number | null = null;
  public hoveredNodeId: number | null = null;
  public hoveredSegmentId: number | null = null;
  public selectedConnectorLaneId: number | null = null;
  public hoveredConnectorTargetLaneId: number | null = null;
  public showHeatmap = false;

  public drawSettings: DrawRoadSettings = {
    forwardCount: 2,
    backwardCount: 2,
    busLane: false,
    speedKmh: 50,
    curved: false,
  };

  private graphData: GraphSyncPayload | null = null;
  private isPanning = false;
  private panMoved = false;
  private lastMouse = { x: 0, y: 0 };

  private draggingNodeId: number | null = null;
  private draggingHandle: { segmentId: number; which: 'p1' | 'p2' } | null = null;

  private drawStart: { nodeId?: number; pos: Vec2 } | null = null;
  private drawVia: Vec2 | null = null;
  private mouseWorld: Vec2 = { x: 0, y: 0 };
  private splitPreviewPoint: Vec2 | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    private camera: Camera,
    private postToWorker: (req: WorkerRequest) => void,
    private onSelectionChange: () => void
  ) {
    this.attachEvents();
  }

  public setGraphData(data: GraphSyncPayload): void {
    this.graphData = data;
    // Clear stale selection IDs if deleted
    if (
      this.selectedNodeId !== null &&
      !data.network.nodes.some((n) => n.id === this.selectedNodeId)
    ) {
      this.selectedNodeId = null;
      this.selectedConnectorLaneId = null;
    }
    if (
      this.selectedSegmentId !== null &&
      !data.network.segments.some((s) => s.id === this.selectedSegmentId)
    ) {
      this.selectedSegmentId = null;
    }
    this.onSelectionChange();
  }

  public setTool(tool: EditorTool): void {
    this.tool = tool;
    this.drawStart = null;
    this.drawVia = null;
    this.splitPreviewPoint = null;
    this.selectedConnectorLaneId = null;
    this.hoveredConnectorTargetLaneId = null;
    this.onSelectionChange();
  }

  public getOverlayState(): RenderOverlayState {
    let drawPreview: RenderOverlayState['drawPreview'] = null;
    if (this.tool === 'draw_road' && this.drawStart) {
      const snap = this.findNearestNode(this.mouseWorld.x, this.mouseWorld.y, 14 / this.camera.zoom + 8);
      drawPreview = {
        startPos: this.drawStart.pos,
        viaPos: this.drawVia,
        endPos: snap ? { x: snap.x, y: snap.y } : this.mouseWorld,
        snappedEndNodeId: snap?.id ?? null,
      };
    }

    return {
      tool: this.tool,
      selectedNodeId: this.selectedNodeId,
      selectedSegmentId: this.selectedSegmentId,
      hoveredNodeId: this.hoveredNodeId,
      hoveredSegmentId: this.hoveredSegmentId,
      selectedConnectorLaneId: this.selectedConnectorLaneId,
      hoveredConnectorTargetLaneId: this.hoveredConnectorTargetLaneId,
      showHeatmap: this.showHeatmap,
      drawPreview,
      splitPreviewPoint: this.splitPreviewPoint,
    };
  }

  private attachEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.lastMouse = { x: sx, y: sy };
      this.mouseWorld = this.camera.screenToWorld(sx, sy);

      // Middle or right mouse always pans
      if (e.button === 1 || e.button === 2) {
        this.isPanning = true;
        this.panMoved = false;
        return;
      }

      if (e.button !== 0 || !this.graphData) return;

      // Handle dragging Bezier handles (p1/p2) in curve_node or inspect
      if (
        (this.tool === 'curve_node' || this.tool === 'inspect') &&
        this.selectedSegmentId !== null
      ) {
        const seg = this.graphData.network.segments.find((s) => s.id === this.selectedSegmentId);
        if (seg) {
          const hp1 = this.camera.worldToScreen(seg.p1.x, seg.p1.y);
          const hp2 = this.camera.worldToScreen(seg.p2.x, seg.p2.y);
          if (Math.hypot(sx - hp1.x, sy - hp1.y) < 12) {
            this.draggingHandle = { segmentId: seg.id, which: 'p1' };
            return;
          }
          if (Math.hypot(sx - hp2.x, sy - hp2.y) < 12) {
            this.draggingHandle = { segmentId: seg.id, which: 'p2' };
            return;
          }
        }
      }

      // Curve_node tool: drag node if clicked
      if (this.tool === 'curve_node') {
        const hitNode = this.findNearestNode(
          this.mouseWorld.x,
          this.mouseWorld.y,
          Math.max(8, 14 / this.camera.zoom)
        );
        if (hitNode) {
          this.draggingNodeId = hitNode.id;
          this.selectedNodeId = hitNode.id;
          this.selectedSegmentId = null;
          this.onSelectionChange();
          return;
        }
        const hitSeg = this.findNearestSegment(this.mouseWorld.x, this.mouseWorld.y);
        if (hitSeg) {
          this.selectedSegmentId = hitSeg.segment.id;
          this.selectedNodeId = null;
          this.onSelectionChange();
          return;
        }
      }

      if (this.tool === 'inspect' || this.tool === 'signal_editor') {
        const hitNode = this.findNearestNode(
          this.mouseWorld.x,
          this.mouseWorld.y,
          Math.max(7, 13 / this.camera.zoom)
        );
        if (hitNode) {
          this.selectedNodeId = hitNode.id;
          this.selectedSegmentId = null;
          this.onSelectionChange();
          return;
        }
        const hitSeg = this.findNearestSegment(this.mouseWorld.x, this.mouseWorld.y);
        if (hitSeg && this.tool === 'inspect') {
          this.selectedSegmentId = hitSeg.segment.id;
          this.selectedNodeId = null;
          this.onSelectionChange();
          return;
        }
        // Empty ground in inspect mode -> pan!
        this.isPanning = true;
        this.panMoved = false;
        return;
      }

      if (this.tool === 'draw_road') {
        this.handleDrawRoadClick();
        return;
      }

      if (this.tool === 'split_road') {
        const hitSeg = this.findNearestSegment(this.mouseWorld.x, this.mouseWorld.y);
        if (hitSeg) {
          this.postToWorker({
            type: 'edit_split_segment',
            segmentId: hitSeg.segment.id,
            tNorm: hitSeg.tNorm,
          });
        }
        return;
      }

      if (this.tool === 'lane_connector') {
        this.handleLaneConnectorClick(sx, sy);
        return;
      }

      if (this.tool === 'bulldoze') {
        const hitNode = this.findNearestNode(
          this.mouseWorld.x,
          this.mouseWorld.y,
          Math.max(7, 13 / this.camera.zoom)
        );
        if (hitNode) {
          this.postToWorker({ type: 'edit_bulldoze_node', nodeId: hitNode.id });
          return;
        }
        const hitSeg = this.findNearestSegment(this.mouseWorld.x, this.mouseWorld.y);
        if (hitSeg) {
          this.postToWorker({ type: 'edit_bulldoze_segment', segmentId: hitSeg.segment.id });
        }
      }
    });

    window.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const dx = sx - this.lastMouse.x;
      const dy = sy - this.lastMouse.y;
      this.lastMouse = { x: sx, y: sy };
      this.mouseWorld = this.camera.screenToWorld(sx, sy);

      if (this.isPanning) {
        if (Math.hypot(dx, dy) > 1) this.panMoved = true;
        this.camera.panByScreenDelta(dx, dy);
        return;
      }

      if (this.draggingNodeId !== null) {
        this.postToWorker({
          type: 'edit_move_node',
          nodeId: this.draggingNodeId,
          x: this.mouseWorld.x,
          y: this.mouseWorld.y,
        });
        return;
      }

      if (this.draggingHandle && this.graphData) {
        const seg = this.graphData.network.segments.find(
          (s) => s.id === this.draggingHandle!.segmentId
        );
        if (seg) {
          const p1 = this.draggingHandle.which === 'p1' ? this.mouseWorld : seg.p1;
          const p2 = this.draggingHandle.which === 'p2' ? this.mouseWorld : seg.p2;
          this.postToWorker({ type: 'edit_handles', segmentId: seg.id, p1, p2 });
        }
        return;
      }

      this.updateHover(sx, sy);
    });

    window.addEventListener('mouseup', () => {
      if (this.isPanning && !this.panMoved && this.tool === 'inspect') {
        this.selectedNodeId = null;
        this.selectedSegmentId = null;
        this.onSelectionChange();
      }
      this.isPanning = false;
      this.draggingNodeId = null;
      this.draggingHandle = null;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
        this.camera.zoomAtScreenPoint(factor, sx, sy);
      },
      { passive: false }
    );
  }

  private updateHover(sx: number, sy: number): void {
    if (!this.graphData) return;

    if (this.tool === 'lane_connector' && this.selectedNodeId !== null && this.selectedConnectorLaneId !== null) {
      const outLane = this.findNearestLaneTip(sx, sy, this.selectedNodeId, false);
      this.hoveredConnectorTargetLaneId = outLane?.id ?? null;
    } else {
      this.hoveredConnectorTargetLaneId = null;
    }

    const hitNode = this.findNearestNode(
      this.mouseWorld.x,
      this.mouseWorld.y,
      Math.max(7, 13 / this.camera.zoom)
    );
    this.hoveredNodeId = hitNode?.id ?? null;

    if (!hitNode) {
      const hitSeg = this.findNearestSegment(this.mouseWorld.x, this.mouseWorld.y);
      this.hoveredSegmentId = hitSeg?.segment.id ?? null;
      this.splitPreviewPoint =
        this.tool === 'split_road' && hitSeg ? hitSeg.point : null;
    } else {
      this.hoveredSegmentId = null;
      this.splitPreviewPoint = null;
    }
  }

  private handleDrawRoadClick(): void {
    const snap = this.findNearestNode(
      this.mouseWorld.x,
      this.mouseWorld.y,
      Math.max(8, 14 / this.camera.zoom)
    );
    const clickPos = snap ? { x: snap.x, y: snap.y } : { ...this.mouseWorld };

    if (!this.drawStart) {
      this.drawStart = { nodeId: snap?.id, pos: clickPos };
      this.drawVia = null;
      return;
    }

    if (this.drawSettings.curved && !this.drawVia) {
      this.drawVia = clickPos;
      return;
    }

    if (Math.hypot(clickPos.x - this.drawStart.pos.x, clickPos.y - this.drawStart.pos.y) < 5) {
      this.drawStart = null;
      this.drawVia = null;
      return;
    }

    const fwd: LaneSpec[] = [];
    for (let i = 0; i < this.drawSettings.forwardCount; i++) {
      fwd.push({
        role:
          this.drawSettings.busLane && i === this.drawSettings.forwardCount - 1
            ? 'bus'
            : 'general',
      });
    }
    const bwd: LaneSpec[] = [];
    for (let i = 0; i < this.drawSettings.backwardCount; i++) {
      bwd.push({
        role:
          this.drawSettings.busLane && i === this.drawSettings.backwardCount - 1
            ? 'bus'
            : 'general',
      });
    }

    this.postToWorker({
      type: 'edit_add_road',
      start: this.drawStart,
      end: { nodeId: snap?.id, pos: clickPos },
      opts: {
        name: 'Calle Propuesta',
        forwardLanes: fwd,
        backwardLanes: bwd,
        speedLimit: this.drawSettings.speedKmh / 3.6,
        via: this.drawVia ?? undefined,
      },
    });

    this.drawStart = null;
    this.drawVia = null;
  }

  private handleLaneConnectorClick(sx: number, sy: number): void {
    if (!this.graphData) return;

    if (this.selectedNodeId !== null) {
      // Check incoming lane tip click
      const inTip = this.findNearestLaneTip(sx, sy, this.selectedNodeId, true);
      if (inTip) {
        this.selectedConnectorLaneId = inTip.id;
        this.onSelectionChange();
        return;
      }

      // Check outgoing lane tip click to toggle connection
      if (this.selectedConnectorLaneId !== null) {
        const outTip = this.findNearestLaneTip(sx, sy, this.selectedNodeId, false);
        if (outTip) {
          const turn = this.graphData.turns.find(
            (t) =>
              t.nodeId === this.selectedNodeId &&
              t.fromLaneId === this.selectedConnectorLaneId &&
              t.toLaneId === outTip.id
          );
          if (turn) {
            this.postToWorker({
              type: 'edit_toggle_turn',
              nodeId: turn.nodeId,
              fromSegmentId: turn.fromSegmentId,
              fromLaneIndex: turn.fromLaneIndex,
              toSegmentId: turn.toSegmentId,
              toLaneIndex: turn.toLaneIndex,
              enabled: !turn.enabled,
            });
            return;
          }
        }
      }
    }

    const hitNode = this.findNearestNode(
      this.mouseWorld.x,
      this.mouseWorld.y,
      Math.max(8, 15 / this.camera.zoom)
    );
    if (hitNode) {
      this.selectedNodeId = hitNode.id;
      this.selectedSegmentId = null;
      this.selectedConnectorLaneId = null;
      this.onSelectionChange();
    }
  }

  private findNearestLaneTip(
    sx: number,
    sy: number,
    nodeId: number,
    isIncoming: boolean
  ) {
    if (!this.graphData) return null;
    let best = null;
    let bestD = 16;
    for (const lane of this.graphData.lanes) {
      if (isIncoming ? lane.toNodeId !== nodeId : lane.fromNodeId !== nodeId) continue;
      const idx = isIncoming ? lane.points.length - 2 : 0;
      const sc = this.camera.worldToScreen(lane.points[idx], lane.points[idx + 1]);
      const d = Math.hypot(sx - sc.x, sy - sc.y);
      if (d < bestD) {
        bestD = d;
        best = lane;
      }
    }
    return best;
  }

  private findNearestNode(wx: number, wy: number, maxDistMeters: number): RoadNode | null {
    if (!this.graphData) return null;
    let best: RoadNode | null = null;
    let bestD = maxDistMeters;
    for (const n of this.graphData.network.nodes) {
      const d = Math.hypot(n.x - wx, n.y - wy);
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  private findNearestSegment(
    wx: number,
    wy: number
  ): { segment: RoadSegment; tNorm: number; point: Vec2 } | null {
    if (!this.graphData) return null;
    const net: RoadNetworkData = this.graphData.network;
    let bestSeg: RoadSegment | null = null;
    let bestD = Math.max(6, 12 / this.camera.zoom);
    let bestT = 0.5;
    let bestPt: Vec2 = { x: wx, y: wy };

    for (const seg of net.segments) {
      const totalWidth = (seg.forwardLanes.length + seg.backwardLanes.length) * seg.laneWidth;
      const hitRadius = Math.max(bestD, totalWidth * 0.6 + 3);
      for (let i = 0; i <= 20; i++) {
        const t = i / 20;
        const p = evalCubicBezier(seg.p0, seg.p1, seg.p2, seg.p3, t);
        const d = Math.hypot(p.x - wx, p.y - wy);
        if (d < hitRadius && d < bestD + 6) {
          bestD = d;
          bestSeg = seg;
          bestT = t;
          bestPt = p;
        }
      }
    }

    if (!bestSeg) return null;
    return { segment: bestSeg, tNorm: bestT, point: bestPt };
  }

  public cancelActiveAction(): void {
    this.drawStart = null;
    this.drawVia = null;
    this.selectedConnectorLaneId = null;
  }
}
