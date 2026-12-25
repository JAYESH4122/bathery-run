/**
 * A regular grid of ground heights in local metres, with smooth (bicubic)
 * sampling. Shared by the offline pipeline and the game.
 */
export interface HeightmapMeta {
  /** World x, z of sample (0, 0). */
  x0: number;
  z0: number;
  /** Metres between samples. */
  step: number;
  cols: number;
  rows: number;
  /** Real elevation (m above sea level) of game height 0. */
  datum: number;
  /** Metres per stored unit in the .bin file. */
  scale: number;
  attribution: string;
}

export class Heightmap {
  constructor(readonly meta: HeightmapMeta, readonly data: Float32Array) {}

  static fromBinary(meta: HeightmapMeta, buf: ArrayBuffer): Heightmap {
    const raw = new Uint16Array(buf);
    const data = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) data[i] = raw[i] * meta.scale;
    return new Heightmap(meta, data);
  }

  /** Area where sampling is fully supported. */
  get bounds() {
    const m = this.meta;
    return { minX: m.x0 + m.step, minZ: m.z0 + m.step, maxX: m.x0 + (m.cols - 2) * m.step, maxZ: m.z0 + (m.rows - 2) * m.step };
  }

  /** Catmull-Rom bicubic height: smooth slopes between 30 m samples instead of facets. */
  sample(x: number, z: number): number {
    const m = this.meta;
    let gx = (x - m.x0) / m.step, gz = (z - m.z0) / m.step;
    gx = gx < 1 ? 1 : gx > m.cols - 2.001 ? m.cols - 2.001 : gx;
    gz = gz < 1 ? 1 : gz > m.rows - 2.001 ? m.rows - 2.001 : gz;
    const ix = Math.floor(gx), iz = Math.floor(gz);
    const fx = gx - ix, fz = gz - iz;
    const d = this.data, c = m.cols;
    let out = 0;
    for (let r = -1; r <= 2; r++) {
      const o = (iz + r) * c + ix;
      const row = cubic(d[o - 1], d[o], d[o + 1], d[o + 2], fx);
      out += row * weight(r, fz);
    }
    return out;
  }
}

function cubic(p0: number, p1: number, p2: number, p3: number, t: number) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}

/** Catmull-Rom basis weight of tap `r` (-1..2) at fraction `t`. */
function weight(r: number, t: number) {
  const t2 = t * t, t3 = t2 * t;
  switch (r) {
    case -1: return 0.5 * (-t3 + 2 * t2 - t);
    case 0: return 0.5 * (3 * t3 - 5 * t2 + 2);
    case 1: return 0.5 * (-3 * t3 + 4 * t2 + t);
    default: return 0.5 * (t3 - t2);
  }
}

/** Zero slope and zero curvature at both ends; used for every terrain blend. */
export function smoother(t: number) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * t * (t * (t * 6 - 15) + 10);
}
