import { SURFACES, type SurfaceInfo } from '../vehicle/config';
import { ROAD_CLASSES, type RoadClass } from './roadClasses';

export interface RoadSeg {
  cls: RoadClass;
  name: string;
  oneway: number;
  /** Junction indices at each end. */
  a: number;
  b: number;
  /** x0, z0, x1, z1, ... in metres. */
  pts: Float32Array;
  halfWidth: number;
}

export interface RoadHit {
  seg: RoadSeg;
  dist: number;
  /** Closest point on the centre line. */
  x: number;
  z: number;
  /** Unit direction of the road at that point (a -> b). */
  dx: number;
  dz: number;
}

interface RoadFile {
  version: number;
  attribution: string;
  scale: number;
  bounds: [number, number, number, number];
  classes: string[];
  names: string[];
  junctions: number[];
  junctionDegree: number[];
  segs: [number, number, number, number, number, number[]][];
}

const CELL = 40;

/** The drivable road graph plus a spatial index for "what am I driving on?". */
export class RoadNetwork {
  readonly segs: RoadSeg[] = [];
  readonly junctions: Float32Array;
  readonly junctionDegree: number[];
  readonly bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  readonly attribution: string;
  /** cell key -> flat [segIndex, pointIndex, ...] of the pieces touching that cell. */
  private readonly grid = new Map<number, number[]>();

  constructor(file: RoadFile) {
    const s = file.scale;
    this.attribution = file.attribution;
    const [minX, minZ, maxX, maxZ] = file.bounds;
    this.bounds = { minX, minZ, maxX, maxZ };
    this.junctions = Float32Array.from(file.junctions, (v) => v * s);
    this.junctionDegree = file.junctionDegree;
    const byId = new Map(ROAD_CLASSES.map((c) => [c.id, c]));
    for (const [c, n, o, a, b, p] of file.segs) {
      const cls = byId.get(file.classes[c]);
      if (!cls) continue;
      this.segs.push({
        cls,
        name: n >= 0 ? file.names[n] : '',
        oneway: o,
        a,
        b,
        pts: Float32Array.from(p, (v) => v * s),
        halfWidth: cls.width / 2,
      });
    }
    this.segs.forEach((seg, si) => {
      const pad = seg.halfWidth + 1;
      for (let i = 0; i + 3 < seg.pts.length; i += 2) {
        const x0 = Math.min(seg.pts[i], seg.pts[i + 2]) - pad;
        const x1 = Math.max(seg.pts[i], seg.pts[i + 2]) + pad;
        const z0 = Math.min(seg.pts[i + 1], seg.pts[i + 3]) - pad;
        const z1 = Math.max(seg.pts[i + 1], seg.pts[i + 3]) + pad;
        for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
          for (let cz = Math.floor(z0 / CELL); cz <= Math.floor(z1 / CELL); cz++) {
            const k = key(cx, cz);
            let list = this.grid.get(k);
            if (!list) this.grid.set(k, (list = []));
            list.push(si, i);
          }
        }
      }
    });
  }

  static async load(url: string): Promise<RoadNetwork> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not load ${url}: ${res.status}`);
    return new RoadNetwork(await res.json());
  }

  /** Distance from (x, z) to piece `i` of segment `si`, squared; writes the closest point into `out`. */
  private pieceDist2(seg: RoadSeg, i: number, x: number, z: number, out: { x: number; z: number; dx: number; dz: number }) {
    const ax = seg.pts[i], az = seg.pts[i + 1];
    const dx = seg.pts[i + 2] - ax, dz = seg.pts[i + 3] - az;
    const len2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2));
    out.x = ax + dx * t;
    out.z = az + dz * t;
    const len = Math.sqrt(len2);
    out.dx = dx / len;
    out.dz = dz / len;
    const ex = x - out.x, ez = z - out.z;
    return ex * ex + ez * ez;
  }

  private readonly tmp = { x: 0, z: 0, dx: 0, dz: 0 };

  /** Fast query for tyres: which surface is under this point? No allocation. */
  surfaceAt = (x: number, z: number): SurfaceInfo => {
    const list = this.grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return SURFACES.ground;
    let best: SurfaceInfo = SURFACES.ground;
    for (let n = 0; n < list.length; n += 2) {
      const seg = this.segs[list[n]];
      const reach = seg.halfWidth + 0.15;
      if (this.pieceDist2(seg, list[n + 1], x, z, this.tmp) <= reach * reach) {
        if (seg.cls.surface === 'asphalt') return SURFACES.asphalt;
        best = SURFACES.dirt;
      }
    }
    return best;
  };

  /** Nearest road within `maxDist` metres, preferring higher-ranked roads when `minRank` is set. */
  nearest(x: number, z: number, maxDist: number, minRank = 0): RoadHit | null {
    let best: RoadHit | null = null;
    let bestD = maxDist * maxDist;
    const consider = (si: number, i: number) => {
      const seg = this.segs[si];
      if (seg.cls.rank < minRank) return;
      const d2 = this.pieceDist2(seg, i, x, z, this.tmp);
      if (d2 < bestD) {
        bestD = d2;
        best = { seg, dist: Math.sqrt(d2), x: this.tmp.x, z: this.tmp.z, dx: this.tmp.dx, dz: this.tmp.dz };
      }
    };
    if (maxDist <= CELL) {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const list = this.grid.get(key(cx + ox, cz + oz));
          if (list) for (let n = 0; n < list.length; n += 2) consider(list[n], list[n + 1]);
        }
      }
    } else {
      this.segs.forEach((seg, si) => {
        for (let i = 0; i + 3 < seg.pts.length; i += 2) consider(si, i);
      });
    }
    return best;
  }
}

function key(cx: number, cz: number) {
  return (cx + 512) * 4096 + (cz + 512);
}
