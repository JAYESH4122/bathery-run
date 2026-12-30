import type { Land } from '../world/land';
import type { Route } from '../world/routing';

/** Base map pixels per metre. */
const SCALE = 0.42;
/** Metres from the jeep to the rim. */
const REACH = 210;

export interface MapDot { x: number; z: number }

/**
 * Round, heading-up minimap. The whole road map is painted once into an
 * off-screen canvas; each update copies the part around the jeep, rotated.
 */
export class Minimap {
  private readonly base: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ox: number;
  private readonly oz: number;
  private readonly size: number;
  route: Route | null = null;
  target: MapDot | null = null;
  block: MapDot | null = null;
  private tick = 0;

  /** Landmark plots to draw. */
  places: { x: number; z: number; w: number; d: number; heading: number }[] = [];
  constructor(canvas: HTMLCanvasElement, land: Land) {
    const ratio = Math.min(2, devicePixelRatio || 1);
    this.size = Math.round(canvas.clientWidth * ratio) || 168;
    canvas.width = canvas.height = this.size;
    this.ctx = canvas.getContext('2d')!;

    const b = land.roads.bounds, pad = REACH + 40;
    this.ox = b.minX - pad;
    this.oz = b.minZ - pad;
    this.base = document.createElement('canvas');
    this.base.width = Math.ceil((b.maxX - b.minX + pad * 2) * SCALE);
    this.base.height = Math.ceil((b.maxZ - b.minZ + pad * 2) * SCALE);
    const g = this.base.getContext('2d')!;
    g.fillStyle = '#cfdcb4';
    g.fillRect(0, 0, this.base.width, this.base.height);
    const path = (pts: ArrayLike<number>, close = false) => {
      g.beginPath();
      for (let i = 0; i < pts.length; i += 2) {
        const x = (pts[i] - this.ox) * SCALE, y = (pts[i + 1] - this.oz) * SCALE;
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      if (close) g.closePath();
    };
    g.lineCap = g.lineJoin = 'round';
    g.fillStyle = g.strokeStyle = '#8fbcd0';
    for (const p of land.water.ponds) {
      path(p.pts, true);
      g.fill();
    }
    for (const l of land.water.lines) {
      g.lineWidth = Math.max(1.2, l.halfWidth * 2 * SCALE);
      path(l.pts);
      g.stroke();
    }
    // Roads: a darker casing first, then the fill, minor roads before major.
    const segs = [...land.roads.segs].sort((a, c) => a.cls.rank - c.cls.rank);
    const width = (rank: number) => (rank >= 8 ? 5.2 : rank >= 6 ? 4.2 : rank >= 4 ? 3 : 2.2);
    g.strokeStyle = '#8c9478';
    for (const s of segs) {
      g.lineWidth = width(s.cls.rank) + 1.6;
      path(s.pts);
      g.stroke();
    }
    for (const s of segs) {
      g.strokeStyle = s.cls.surface === 'dirt' ? '#d9c39a' : s.cls.rank >= 7 ? '#fff6dc' : '#fbfaf2';
      g.lineWidth = width(s.cls.rank);
      path(s.pts);
      g.stroke();
    }
  }

  /** Redraw around the jeep. Cheap, but there is no need to do it every frame. */
  update(x: number, z: number, heading: number, dots?: ArrayLike<number>, dotCount = 0) {
    if (this.tick++ % 2) return;
    const g = this.ctx, S = this.size, R = S / 2, k = R / REACH;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, S, S);
    g.save();
    g.beginPath();
    g.arc(R, R, R - 2, 0, Math.PI * 2);
    g.clip();
    g.fillStyle = '#cfdcb4';
    g.fillRect(0, 0, S, S);
    // World metres -> canvas, heading up.
    g.translate(R, R);
    g.rotate(-heading);
    g.scale(k, k);
    g.translate(-x, -z);
    const src = REACH * 1.45;
    g.drawImage(this.base, (x - src - this.ox) * SCALE, (z - src - this.oz) * SCALE, src * 2 * SCALE, src * 2 * SCALE, x - src, z - src, src * 2, src * 2);

    if (this.route) {
      const p = this.route.pts;
      g.lineCap = g.lineJoin = 'round';
      for (const [colour, w] of [['#7a3a12', 7], ['#f2a82e', 4.2]] as const) {
        g.strokeStyle = colour;
        g.lineWidth = (w * (S / 168)) / k;
        g.beginPath();
        g.moveTo(x, z);
        for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
        g.stroke();
      }
    }
    // Landmarks: their plots, in a quiet brick red.
    g.fillStyle = '#b06a4f';
    for (const s of this.places) {
      if (Math.abs(s.x - x) > 400 || Math.abs(s.z - z) > 400) continue;
      g.save();
      g.translate(s.x, s.z);
      g.rotate(s.heading);
      g.fillRect(-s.w / 2, -s.d / 2, s.w, s.d);
      g.restore();
    }
    if (dots) {
      g.fillStyle = '#3d4f5c';
      for (let i = 0; i < dotCount; i++) {
        g.beginPath();
        g.arc(dots[i * 2], dots[i * 2 + 1], 3.4 / k * (S / 168), 0, Math.PI * 2);
        g.fill();
      }
    }
    if (this.block) this.cross(this.block.x, this.block.z, 9 / k * (S / 168));
    g.restore();

    // Target: on the map if in range, pinned to the rim if not.
    if (this.target) {
      const dx = this.target.x - x, dz = this.target.z - z;
      const c = Math.cos(-heading), s = Math.sin(-heading);
      let px = (dx * c - dz * s) * k, py = (dx * s + dz * c) * k;
      const d = Math.hypot(px, py), max = R - 9 * (S / 168);
      if (d > max) {
        px *= max / d;
        py *= max / d;
      }
      g.fillStyle = '#b4472b';
      g.strokeStyle = '#fff6dc';
      g.lineWidth = 2.5 * (S / 168);
      g.beginPath();
      g.arc(R + px, R + py, 6.5 * (S / 168), 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    // The jeep: an arrow, always pointing up.
    const a = S / 168;
    g.fillStyle = '#1f3b2d';
    g.strokeStyle = '#fff6dc';
    g.lineWidth = 2 * a;
    g.beginPath();
    g.moveTo(R, R - 9 * a);
    g.lineTo(R + 6.5 * a, R + 7 * a);
    g.lineTo(R, R + 3.5 * a);
    g.lineTo(R - 6.5 * a, R + 7 * a);
    g.closePath();
    g.stroke();
    g.fill();
    // North mark on the rim.
    const nx = R + Math.sin(-heading) * (R - 11 * a), ny = R - Math.cos(-heading) * (R - 11 * a);
    g.fillStyle = 'rgba(23, 37, 29, 0.85)';
    g.beginPath();
    g.arc(nx, ny, 8 * a, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f4ecd8';
    g.font = `800 ${10 * a}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('N', nx, ny + 0.5 * a);
  }

  private cross(x: number, z: number, r: number) {
    const g = this.ctx;
    g.strokeStyle = '#fff6dc';
    g.lineWidth = r * 0.75;
    g.lineCap = 'round';
    for (const pass of [0, 1]) {
      if (pass) {
        g.strokeStyle = '#c8201c';
        g.lineWidth = r * 0.42;
      }
      g.beginPath();
      g.moveTo(x - r, z - r);
      g.lineTo(x + r, z + r);
      g.moveTo(x + r, z - r);
      g.lineTo(x - r, z + r);
      g.stroke();
    }
  }
}
