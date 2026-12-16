import type { Vec2 } from '../../packages/sim-core/types.ts';

export class Camera {
  public centerX = 0;
  public centerY = 0;
  /** Pixels per meter (zoom). Overview ~1.4, junction close-up ~6-14 */
  public zoom = 2.0;
  public width = 1280;
  public height = 720;

  public resize(w: number, h: number): void {
    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
  }

  public worldToScreen(wx: number, wy: number): Vec2 {
    return {
      x: this.width * 0.5 + (wx - this.centerX) * this.zoom,
      // World +Y is North -> screen -Y is up
      y: this.height * 0.5 - (wy - this.centerY) * this.zoom,
    };
  }

  public screenToWorld(sx: number, sy: number): Vec2 {
    return {
      x: this.centerX + (sx - this.width * 0.5) / this.zoom,
      y: this.centerY - (sy - this.height * 0.5) / this.zoom,
    };
  }

  public panByScreenDelta(dx: number, dy: number): void {
    this.centerX -= dx / this.zoom;
    this.centerY += dy / this.zoom;
  }

  public zoomAtScreenPoint(factor: number, sx: number, sy: number): void {
    const before = this.screenToWorld(sx, sy);
    const nextZoom = Math.min(28, Math.max(0.55, this.zoom * factor));
    this.zoom = nextZoom;
    const after = this.screenToWorld(sx, sy);
    this.centerX += before.x - after.x;
    this.centerY += before.y - after.y;
  }

  public focusOn(wx: number, wy: number, targetZoom?: number): void {
    this.centerX = wx;
    this.centerY = wy;
    if (targetZoom !== undefined) this.zoom = targetZoom;
  }
}
