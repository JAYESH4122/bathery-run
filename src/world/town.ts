import { siteDistance } from './sites';
import * as THREE from 'three';
import { BUILDING_KINDS, type BuildingKind } from './buildingKinds';
import type { Land } from './land';
import { SIGN_COLS, SIGN_COUNT, SIGN_ROWS, STOP_SIGN } from './signNames';

/** Storey height, metres. The wall shader uses the same number. */
export const STOREY = 3.1;

export interface Footprint {
  seed: number;
  kind: BuildingKind;
  /** Floors from the map data; 0 = unknown. */
  floors: number;
  /** x0, z0, x1, z1 ... clockwise seen from above. */
  ring: Float32Array;
  cx: number; cz: number;
  minX: number; maxX: number; minZ: number; maxZ: number;
  area: number;
}

/** What the generator decided a footprint is. */
export type Use = 'house' | 'shop' | 'hall' | 'worship' | 'shed';
export interface Plan {
  use: Use;
  floors: number;
  /** Edge index facing the road. */
  front: number;
  hipped: boolean;
  parapet: number;
  paint: number;
}

export interface TownTile {
  geometry: THREE.BufferGeometry;
  wires: THREE.BufferGeometry | null;
  /** Tile-local triangle soup of everything solid, or null. */
  solid: { vertices: Float32Array; indices: Uint32Array } | null;
  triangles: number;
  buildings: number;
}

interface TownFile { scale: number; buildings: number; stops: [number, number][]; attribution: string }

/** Wall styles understood by the shader. */
const S = { wall: 0, shopFront: 1, side: 2, hall: 3, houseFront: 4, flatRoof: 5, tiles: 6, sign: 7, plain: 8 } as const;

const lin = (hex: number): [number, number, number] => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};
// Kerala wall paints: creams and whites, with the odd loud one.
const HOUSE_PAINT = [0xf1e6c8, 0xf4efe2, 0xe9d9a6, 0xcfe3c1, 0xf0c9b4, 0xbfd9e6, 0xe8e2d2, 0xf2d58a, 0xd9c7e0, 0xe2b98f, 0xc7e0d3, 0xf5f1e8].map(lin);
const SHOP_PAINT = [0xe9e2cf, 0xf0e0a0, 0xd8e4ea, 0xe6c3a0, 0xdcd6c6, 0xc9dcc0, 0xeeeae0, 0xe3a878, 0x9fc3d6, 0xd9d0b8].map(lin);
const HALL_PAINT = [0xf1ecdd, 0xe9dfc2, 0xf3ead0, 0xdfe6e8].map(lin);
const ROOF_GREY = [0x8d8a84, 0x9a968c, 0x7f7c78, 0xa39d90].map(lin);
const TILE_RED = [0xa5543a, 0x96492f, 0xb3623f, 0x8a4a36].map(lin);
const CONCRETE = lin(0x9b978d), CONCRETE_DARK = lin(0x6f6c66), TANK = lin(0x1c1c1e), TANK_BLUE = lin(0x2b5f9e);
const POLE = lin(0xa7a39a), SHELTER = lin(0xe8cf6a), SHELTER_ROOF = lin(0x7c8a94), WHITE = lin(0xffffff);

function rand(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects one tile's worth of town geometry. Coordinates are tile-local. */
class Builder {
  pos: number[] = []; nor: number[] = []; col: number[] = []; wall: number[] = []; style: number[] = []; idx: number[] = [];
  solidPos: number[] = []; solidIdx: number[] = [];
  wire: number[] = [];

  vert(x: number, y: number, z: number, n: readonly number[], c: readonly number[], u: number, v: number, len: number, top: number, style: number, seed: number) {
    this.pos.push(x, y, z);
    this.nor.push(n[0], n[1], n[2]);
    this.col.push(c[0], c[1], c[2]);
    this.wall.push(u, v, len, top);
    this.style.push(style, seed);
    return this.pos.length / 3 - 1;
  }
  /** Triangle wound so its front face is the side its normal points to (the material is double-sided and lights by facing). */
  tri(a: number, b: number, c: number) {
    const p = this.pos, n = this.nor;
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const facing = (uy * vz - uz * vy) * n[a * 3] + (uz * vx - ux * vz) * n[a * 3 + 1] + (ux * vy - uy * vx) * n[a * 3 + 2];
    if (facing >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }
  /** Flat quad, corners in order. uv = [u0,v0, u1,v1, u2,v2, u3,v3]. */
  quad(p: readonly number[], n: readonly number[], c: readonly number[], uv: readonly number[], len: number, top: number, style: number, seed: number, solid = false) {
    const a = this.vert(p[0], p[1], p[2], n, c, uv[0], uv[1], len, top, style, seed);
    this.vert(p[3], p[4], p[5], n, c, uv[2], uv[3], len, top, style, seed);
    this.vert(p[6], p[7], p[8], n, c, uv[4], uv[5], len, top, style, seed);
    this.vert(p[9], p[10], p[11], n, c, uv[6], uv[7], len, top, style, seed);
    this.tri(a, a + 1, a + 2);
    this.tri(a, a + 2, a + 3);
    if (solid) {
      const s = this.solidPos.length / 3;
      this.solidPos.push(...p);
      this.solidIdx.push(s, s + 1, s + 2, s, s + 2, s + 3);
    }
  }
  /** Box with its local x axis along (ax, az). Plain colour; top lit, underside dark. */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, ax: number, az: number, c: readonly number[], solid = false) {
    const X = [ax, 0, az], Z = [-az, 0, ax];
    const corner = (sx: number, sy: number, sz: number) => [cx + X[0] * hx * sx + Z[0] * hz * sz, cy + hy * sy, cz + X[2] * hx * sx + Z[2] * hz * sz];
    const face = (n: number[], q: number[][], shade: number) => this.quad(q.flat(), n, [c[0] * shade, c[1] * shade, c[2] * shade], ZERO8, 0, 0, S.plain, 0, solid);
    face([0, 1, 0], [corner(-1, 1, -1), corner(1, 1, -1), corner(1, 1, 1), corner(-1, 1, 1)], 1);
    face([0, -1, 0], [corner(-1, -1, -1), corner(1, -1, -1), corner(1, -1, 1), corner(-1, -1, 1)], 0.8);
    face(X, [corner(1, -1, -1), corner(1, 1, -1), corner(1, 1, 1), corner(1, -1, 1)], 0.92);
    face([-X[0], 0, -X[2]], [corner(-1, -1, -1), corner(-1, 1, -1), corner(-1, 1, 1), corner(-1, -1, 1)], 0.92);
    face(Z, [corner(-1, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(-1, 1, 1)], 0.96);
    face([-Z[0], 0, -Z[2]], [corner(-1, -1, -1), corner(1, -1, -1), corner(1, 1, -1), corner(-1, 1, -1)], 0.96);
  }
  /** Upright prism (poles, tanks). */
  prism(cx: number, y0: number, cz: number, r: number, h: number, sides: number, c: readonly number[], cap = true) {
    const ring: number[] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      ring.push(Math.cos(a), Math.sin(a));
    }
    const first = this.pos.length / 3;
    for (let i = 0; i < sides; i++) {
      const n = [ring[i * 2], 0, ring[i * 2 + 1]];
      this.vert(cx + n[0] * r, y0, cz + n[2] * r, n, c, 0, 0, 0, 0, S.plain, 0);
      this.vert(cx + n[0] * r, y0 + h, cz + n[2] * r, n, c, 0, 0, 0, 0, S.plain, 0);
    }
    for (let i = 0; i < sides; i++) {
      const a = first + i * 2, b = first + ((i + 1) % sides) * 2;
      this.tri(a, b, b + 1);
      this.tri(a, b + 1, a + 1);
    }
    if (cap) {
      const t = this.pos.length / 3;
      for (let i = 0; i < sides; i++) this.vert(cx + ring[i * 2] * r, y0 + h, cz + ring[i * 2 + 1] * r, UP, c, 0, 0, 0, 0, S.plain, 0);
      for (let i = 1; i + 1 < sides; i++) this.tri(t, t + i, t + i + 1);
    }
  }
}
const ZERO8 = [0, 0, 0, 0, 0, 0, 0, 0];
const UP = [0, 1, 0];

const GRID = 32;
const gkey = (cx: number, cz: number) => (cx + 2048) * 4096 + (cz + 2048);

/**
 * Every building, pole and bus shelter in the play area. Holds the footprints
 * from the pipeline and grows each tile's town on demand. Deterministic: the
 * same footprint always becomes the same building.
 */
export class Town {
  readonly footprints: Footprint[] = [];
  private readonly grid = new Map<number, number[]>();
  private readonly byTile = new Map<number, number[]>();
  /** Poles: x, z, road direction x, z, index of the pole the wires run on to (or -1). */
  private readonly poles: number[] = [];
  private readonly polesByTile = new Map<number, number[]>();
  private readonly sheltersByTile = new Map<number, number[][]>();
  shelterCount = 0;
  /** Every bus shelter: x, z, and the unit vector from the road to its back wall. */
  readonly shelters: number[][] = [];

  constructor(bin: ArrayBuffer, readonly meta: TownFile, private readonly land: Land, private readonly tile = 128) {
    const dv = new DataView(bin);
    const count = dv.getUint32(0, true);
    let o = 4;
    for (let b = 0; b < count; b++) {
      const seed = dv.getUint32(o, true), info = dv.getUint32(o + 4, true);
      const n = info >>> 16;
      let x = dv.getInt32(o + 8, true), z = dv.getInt32(o + 12, true);
      o += 16;
      const ring = new Float32Array(n * 2);
      ring[0] = x * meta.scale;
      ring[1] = z * meta.scale;
      for (let i = 1; i < n; i++, o += 4) {
        x += dv.getInt16(o, true);
        z += dv.getInt16(o + 2, true);
        ring[i * 2] = x * meta.scale;
        ring[i * 2 + 1] = z * meta.scale;
      }
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, cx = 0, cz = 0, area = 0;
      for (let i = 0; i < n; i++) {
        const px = ring[i * 2], pz = ring[i * 2 + 1], qx = ring[((i + 1) % n) * 2], qz = ring[((i + 1) % n) * 2 + 1];
        minX = Math.min(minX, px); maxX = Math.max(maxX, px); minZ = Math.min(minZ, pz); maxZ = Math.max(maxZ, pz);
        cx += px; cz += pz;
        area += px * qz - qx * pz;
      }
      const f: Footprint = { seed, kind: BUILDING_KINDS[info & 255] ?? 'unknown', floors: (info >>> 8) & 255, ring, cx: cx / n, cz: cz / n, minX, maxX, minZ, maxZ, area: area / 2 };
      const id = this.footprints.push(f) - 1;
      for (let gx = Math.floor((minX - 3) / GRID); gx <= Math.floor((maxX + 3) / GRID); gx++) {
        for (let gz = Math.floor((minZ - 3) / GRID); gz <= Math.floor((maxZ + 3) / GRID); gz++) push(this.grid, gkey(gx, gz), id);
      }
      push(this.byTile, gkey(Math.floor(f.cx / tile), Math.floor(f.cz / tile)), id);
    }
    this.placePoles();
    this.placeShelters();
  }

  static async load(dir: string, land: Land): Promise<Town> {
    const [bin, meta] = await Promise.all([fetch(dir + 'buildings.bin').then((r) => r.arrayBuffer()), fetch(dir + 'town.json').then((r) => r.json() as Promise<TownFile>)]);
    return new Town(bin, meta, land);
  }

  /** Is (x, z) inside a building, or within `margin` metres of its walls? */
  inside(x: number, z: number, margin = 0): boolean {
    const list = this.grid.get(gkey(Math.floor(x / GRID), Math.floor(z / GRID)));
    if (!list) return false;
    for (const id of list) {
      const f = this.footprints[id];
      if (x < f.minX - margin || x > f.maxX + margin || z < f.minZ - margin || z > f.maxZ + margin) continue;
      const r = f.ring, n = r.length / 2;
      let inside = false;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const xi = r[i * 2], zi = r[i * 2 + 1], xj = r[j * 2], zj = r[j * 2 + 1];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        if (margin > 0) {
          const dx = xj - xi, dz = zj - zi;
          const t = Math.max(0, Math.min(1, ((x - xi) * dx + (z - zi) * dz) / (dx * dx + dz * dz || 1)));
          if (Math.hypot(x - xi - dx * t, z - zi - dz * t) < margin) return true;
        }
      }
      if (inside) return true;
    }
    return false;
  }

  private readonly tops = new Map<number, number>();
  /** Height of the top of a building's walls. */
  private topOf(id: number): number {
    let top = this.tops.get(id);
    if (top === undefined) {
      const f = this.footprints[id], plan = this.plan(f);
      let hi = -Infinity;
      for (let i = 0; i < f.ring.length; i += 2) hi = Math.max(hi, this.land.heightAt(f.ring[i], f.ring[i + 1]));
      top = hi + 0.3 + plan.floors * STOREY * (plan.use === 'worship' ? 1.35 : 1) + plan.parapet + (plan.hipped ? 1.5 : 0);
      this.tops.set(id, top);
    }
    return top;
  }

  /**
   * How far along the line a -> b (0..1) you can see before a wall taller than `y` gets in the way; 1 = clear.
   * For lines a few metres long: the camera uses it to stay out of buildings.
   */
  clearAlong(ax: number, az: number, bx: number, bz: number, y: number): number {
    let best = 1;
    const dx = bx - ax, dz = bz - az;
    let lastKey = -1;
    for (let s = 0; s <= 2; s++) {
      const key = gkey(Math.floor((ax + (dx * s) / 2) / GRID), Math.floor((az + (dz * s) / 2) / GRID));
      if (key === lastKey) continue;
      lastKey = key;
      const list = this.grid.get(key);
      if (!list) continue;
      for (const id of list) {
        const f = this.footprints[id];
        if (Math.max(ax, bx) < f.minX || Math.min(ax, bx) > f.maxX || Math.max(az, bz) < f.minZ || Math.min(az, bz) > f.maxZ) continue;
        if (this.topOf(id) < y) continue;
        const r = f.ring, n = r.length / 2;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const ex = r[i * 2] - r[j * 2], ez = r[i * 2 + 1] - r[j * 2 + 1];
          const den = dx * ez - dz * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((r[j * 2] - ax) * ez - (r[j * 2 + 1] - az) * ex) / den;
          const u = ((r[j * 2] - ax) * dz - (r[j * 2 + 1] - az) * dx) / den;
          if (t >= 0 && t < best && u >= 0 && u <= 1) best = t;
        }
      }
    }
    return best;
  }

  // ------------------------------------------------------------ street furniture
  private placePoles() {
    const { roads, water } = this.land;
    const SPACING = 44;
    const wc = { t: 1, y: 0, depth: 0 };
    roads.segs.forEach((seg, si) => {
      if (seg.cls.surface !== 'asphalt' || seg.cls.rank < 3 || seg.cls.id.endsWith('_link')) return;
      const side = (Math.imul(si + 7, 2654435761) >>> 0) % 2 ? 1 : -1;
      const off = seg.halfWidth + 1.5;
      let next = SPACING * (0.3 + ((Math.imul(si + 3, 40503) >>> 0) % 100) / 250), walked = 0, prev = -1;
      for (let i = 0; i + 3 < seg.pts.length; i += 2) {
        const x0 = seg.pts[i], z0 = seg.pts[i + 1], dx = seg.pts[i + 2] - x0, dz = seg.pts[i + 3] - z0;
        const len = Math.hypot(dx, dz);
        if (len < 1e-3) continue;
        const ux = dx / len, uz = dz / len;
        while (next <= walked + len) {
          const t = next - walked;
          next += SPACING;
          let placed = -1;
          for (const s of [side, -side]) {
            const x = x0 + ux * t - uz * off * s, z = z0 + uz * t + ux * off * s;
            if (this.inside(x, z, 1.4) || roads.edgeAt(x, z) < 1.0 || water.carve(x, z, wc).depth > 0) continue;
            placed = this.poles.length / 5;
            this.poles.push(x, z, ux, uz, -1);
            push(this.polesByTile, gkey(Math.floor(x / this.tile), Math.floor(z / this.tile)), placed);
            break;
          }
          if (placed >= 0 && prev >= 0 && Math.hypot(this.poles[prev * 5] - this.poles[placed * 5], this.poles[prev * 5 + 1] - this.poles[placed * 5 + 1]) < SPACING * 1.6) this.poles[prev * 5 + 4] = placed;
          prev = placed;
        }
        walked += len;
      }
    });
  }
  /** Every third pole carries a street lamp. */
  lampPosts(): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    for (let i = 0; i < this.poles.length / 5; i += 3) out.push({ x: this.poles[i * 5], z: this.poles[i * 5 + 1] });
    return out;
  }

  get poleCount() {
    return this.poles.length / 5;
  }

  private placeShelters() {
    const { roads } = this.land;
    for (const [sx, sz] of this.meta.stops) {
      const hit = roads.nearest(sx, sz, 30);
      if (!hit) continue;
      // Shelter on the side the stop was mapped; if it sits on the centre line, the left of a -> b.
      const cross = (sx - hit.x) * -hit.dz + (sz - hit.z) * hit.dx;
      for (const side of Math.abs(cross) > 0.6 ? [Math.sign(cross), -Math.sign(cross)] : [-1, 1]) {
        const off = hit.seg.halfWidth + 2.4;
        const x = hit.x - hit.dz * off * side, z = hit.z + hit.dx * off * side;
        // A landmark's plot has its own furniture (the bus stand has its own shelter).
        if (this.land.sites.some((k) => siteDistance(k, x, z) < 3)) continue;
        if (this.inside(x, z, 2.2) || roads.edgeAt(x, z) < 1.6) continue;
        // Faces the road: the open front looks back along the offset.
        push(this.sheltersByTile, gkey(Math.floor(x / this.tile), Math.floor(z / this.tile)), [x, z, -hit.dz * side, hit.dx * side]);
        this.shelters.push([x, z, -hit.dz * side, hit.dx * side]);
        this.shelterCount++;
        break;
      }
    }
  }

  // ------------------------------------------------------------------ buildings
  /** Decide what a footprint is. Pure function of the footprint and the roads around it. */
  plan(f: Footprint): Plan {
    const rnd = rand(f.seed);
    const r = f.ring, n = r.length / 2;
    const hit = this.land.roads.nearest(f.cx, f.cz, 40);
    let front = 0, best = -Infinity;
    for (let i = 0; i < n; i++) {
      const x0 = r[i * 2], z0 = r[i * 2 + 1], dx = r[((i + 1) % n) * 2] - x0, dz = r[((i + 1) % n) * 2 + 1] - z0;
      const len = Math.hypot(dx, dz) || 1;
      let score = Math.min(len, 9);
      if (hit) {
        const mx = hit.x - (x0 + dx / 2), mz = hit.z - (z0 + dz / 2), ml = Math.hypot(mx, mz) || 1;
        score *= ((dz / len) * mx - (dx / len) * mz) / ml;
      }
      if (score > best) {
        best = score;
        front = i;
      }
    }
    const roadGap = hit ? hit.dist - hit.seg.halfWidth - Math.sqrt(f.area) / 2 : Infinity;
    const rank = hit ? hit.seg.cls.rank : 0;
    const centre = Math.hypot(f.cx, f.cz);
    let use: Use;
    if (f.kind === 'religious') use = 'worship';
    else if (f.kind === 'education' || f.kind === 'medical' || f.kind === 'civic') use = 'hall';
    else if (f.kind === 'commercial') use = 'shop';
    else if (f.kind === 'residential') use = 'house';
    else if (f.area < 24) use = 'shed';
    else if (f.area > 480) use = 'hall';
    else {
      const p = rank >= 5 && roadGap < 9 ? (centre < 1100 ? 0.92 : rank >= 7 ? 0.5 : 0.12) : rank >= 3 && roadGap < 7 && centre < 700 ? 0.5 : 0;
      use = rnd() < p ? 'shop' : 'house';
    }
    const pick = rnd();
    let floors = f.floors;
    if (!floors) {
      if (use === 'shed') floors = 1;
      else if (use === 'worship') floors = 1;
      else if (use === 'hall') floors = pick < 0.45 ? 2 : pick < 0.8 ? 3 : 1;
      else if (use === 'shop') floors = centre < 900 ? (pick < 0.3 ? 1 : pick < 0.75 ? 2 : 3) : pick < 0.6 ? 1 : 2;
      else floors = pick < 0.62 || f.area < 45 ? 1 : 2;
    }
    floors = Math.min(floors, 5);
    // Tiled hipped roofs only where the outline is a plain rectangle.
    let hipped = false;
    if (n === 4 && f.area > 30 && f.area < 300 && (use === 'house' || use === 'worship' || use === 'shed')) {
      let square = true;
      for (let i = 0; i < 4; i++) {
        const ax = r[((i + 1) % 4) * 2] - r[i * 2], az = r[((i + 1) % 4) * 2 + 1] - r[i * 2 + 1];
        const bx = r[((i + 2) % 4) * 2] - r[((i + 1) % 4) * 2], bz = r[((i + 2) % 4) * 2 + 1] - r[((i + 1) % 4) * 2 + 1];
        if (Math.abs(ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1) > 0.25) square = false;
      }
      hipped = square && rnd() < (use === 'worship' ? 0.9 : floors === 1 ? 0.55 : 0.3);
    } else rnd();
    const parapet = hipped ? 0 : use === 'shop' ? 1.0 : use === 'shed' ? 0.25 : 0.75;
    return { use, floors, front, hipped, parapet, paint: Math.floor(rnd() * 1000) };
  }

  private building(B: Builder, f: Footprint, ox: number, oz: number) {
    const land = this.land;
    const plan = this.plan(f);
    const rnd = rand(f.seed ^ 0x9e3779b9);
    const r = f.ring, n = r.length / 2;
    const seed = (f.seed % 9973) / 9973;
    let hi = -Infinity, lo = Infinity;
    for (let i = 0; i < n; i++) {
      const g = land.heightAt(r[i * 2], r[i * 2 + 1]);
      hi = Math.max(hi, g);
      lo = Math.min(lo, g);
    }
    const floorY = hi + (plan.use === 'shed' ? 0.1 : 0.3), lowY = lo - 0.7;
    const storey = plan.use === 'worship' ? STOREY * 1.35 : STOREY;
    const top = plan.floors * storey;
    const wallTop = floorY + top + plan.parapet;
    const palette = plan.use === 'shop' ? SHOP_PAINT : plan.use === 'hall' || plan.use === 'worship' ? HALL_PAINT : HOUSE_PAINT;
    const paint = plan.use === 'worship' ? HALL_PAINT[0] : palette[plan.paint % palette.length];

    for (let i = 0; i < n; i++) {
      const x0 = r[i * 2] - ox, z0 = r[i * 2 + 1] - oz, x1 = r[((i + 1) % n) * 2] - ox, z1 = r[((i + 1) % n) * 2 + 1] - oz;
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) continue;
      const nrm = [(z1 - z0) / len, 0, -(x1 - x0) / len];
      const isFront = i === plan.front;
      const style =
        plan.use === 'hall' || plan.use === 'worship' ? S.hall
        : plan.use === 'shed' ? S.side
        : plan.use === 'shop' ? (isFront ? S.shopFront : S.side)
        : isFront ? S.houseFront : S.wall;
      const v0 = lowY - floorY, v1 = wallTop - floorY;
      // Scale u so the shader's storey height matches taller halls of worship.
      const k = STOREY / storey;
      B.quad([x0, lowY, z0, x1, lowY, z1, x1, wallTop, z1, x0, wallTop, z0], nrm, paint, [0, v0 * k, len, v0 * k, len, v1 * k, 0, v1 * k], len, top * k, style, (seed + i * 0.137) % 1, true);

      if (isFront && plan.use === 'shop' && len > 2.6) {
        // Sunshade slab over the shutters, and a signboard for each shop unit above it.
        const ux = (x1 - x0) / len, uz = (z1 - z0) / len;
        const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
        B.box(mx + nrm[0] * 0.55, floorY + 2.68, mz + nrm[2] * 0.55, len / 2, 0.06, 0.55, ux, uz, CONCRETE);
        const units = Math.max(1, Math.floor(len / 4.4));
        const uw = len / units;
        for (let u = 0; u < units; u++) {
          if (rnd() < 0.12) continue;
          const w = Math.min(uw - 0.3, 4.6), h = Math.min(1.05, w / 3.6);
          const c = (u + 0.5) * uw;
          const sx = x0 + ux * c + nrm[0] * 0.16, sz = z0 + uz * c + nrm[2] * 0.16, sy = floorY + 2.8;
          const which = Math.floor(rnd() * (SIGN_COUNT - 1));
          const su = (which % SIGN_COLS) / SIGN_COLS, sv = 1 - Math.floor(which / SIGN_COLS) / SIGN_ROWS;
          const du = 1 / SIGN_COLS, dv = 1 / SIGN_ROWS;
          // The ring runs right to left as seen from the street, so the text's left edge is at the far end.
          B.quad(
            [sx - ux * w / 2, sy, sz - uz * w / 2, sx + ux * w / 2, sy, sz + uz * w / 2, sx + ux * w / 2, sy + h, sz + uz * w / 2, sx - ux * w / 2, sy + h, sz - uz * w / 2],
            nrm, WHITE, [su + du, sv - dv, su, sv - dv, su, sv, su + du, sv], 0, 0, S.sign, 0,
          );
        }
      }
    }

    const roofY = floorY + top;
    if (plan.hipped) this.hippedRoof(B, r, ox, oz, roofY - 0.05, TILE_RED[plan.paint % TILE_RED.length], seed);
    else {
      const grey = ROOF_GREY[plan.paint % ROOF_GREY.length];
      const first = B.pos.length / 3;
      const pts: THREE.Vector2[] = [];
      for (let i = 0; i < n; i++) {
        pts.push(new THREE.Vector2(r[i * 2], r[i * 2 + 1]));
        B.vert(r[i * 2] - ox, roofY, r[i * 2 + 1] - oz, UP, grey, r[i * 2], r[i * 2 + 1], 0, 0, S.flatRoof, seed);
      }
      if (n === 3) B.tri(first, first + 1, first + 2);
      
      else for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) B.tri(first + t[0], first + t[1], first + t[2]);
      // A water tank on the roof: black or blue plastic.
      if (plan.use !== 'shed' && plan.use !== 'worship' && f.area > 55 && rnd() < 0.4 && this.inside(f.cx, f.cz)) {
        const tx = f.cx + (r[0] - f.cx) * 0.45 - ox, tz = f.cz + (r[1] - f.cz) * 0.45 - oz;
        B.box(tx, roofY + 0.45, tz, 0.7, 0.45, 0.7, 1, 0, CONCRETE_DARK);
        B.prism(tx, roofY + 0.9, tz, 0.58, 1.15, 7, rnd() < 0.3 ? TANK_BLUE : TANK);
      }
    }
  }

  private hippedRoof(B: Builder, r: Float32Array, ox: number, oz: number, eaveY: number, colour: readonly number[], seed: number) {
    const P = (i: number) => [r[(i % 4) * 2] - ox, r[(i % 4) * 2 + 1] - oz];
    const k = Math.hypot(P(1)[0] - P(0)[0], P(1)[1] - P(0)[1]) >= Math.hypot(P(2)[0] - P(1)[0], P(2)[1] - P(1)[1]) ? 0 : 1;
    const cx = (P(0)[0] + P(1)[0] + P(2)[0] + P(3)[0]) / 4, cz = (P(0)[1] + P(1)[1] + P(2)[1] + P(3)[1]) / 4;
    // Eaves overhang the walls.
    const q = [0, 1, 2, 3].map((i) => {
      const [x, z] = P(i + k);
      const l = Math.hypot(x - cx, z - cz) || 1;
      return [x + ((x - cx) / l) * 0.7, z + ((z - cz) / l) * 0.7];
    });
    const L = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), s = Math.hypot(q[2][0] - q[1][0], q[2][1] - q[1][1]) / 2;
    const dx = (q[1][0] - q[0][0]) / L, dz = (q[1][1] - q[0][1]) / L;
    const inset = Math.min(s, L * 0.45), rise = s * 0.5;
    const ra = [(q[0][0] + q[3][0]) / 2 + dx * inset, (q[0][1] + q[3][1]) / 2 + dz * inset];
    const rb = [(q[1][0] + q[2][0]) / 2 - dx * inset, (q[1][1] + q[2][1]) / 2 - dz * inset];
    const y1 = eaveY + rise;
    const face = (a: number[], b: number[], c: number[], d: number[] | null) => {
      // a, b on the eave; c (and d) on the ridge.
      const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez) || 1;
      const ux = ex / el, uz = ez / el;
      // Normal: eave direction x up-slope direction, pointed skyward.
      const sx = c[0] - a[0] - ux * ((c[0] - a[0]) * ux + (c[1] - a[1]) * uz), sz = c[1] - a[1] - uz * ((c[0] - a[0]) * ux + (c[1] - a[1]) * uz);
      const run = Math.hypot(sx, sz) || 1, slope = Math.hypot(run, rise);
      const nrm = [(-sx / run) * (rise / slope), run / slope, (-sz / run) * (rise / slope)];
      const u = (p: number[]) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uz;
      const va = B.vert(a[0], eaveY, a[1], nrm, colour, 0, 0, 0, 0, S.tiles, seed);
      B.vert(b[0], eaveY, b[1], nrm, colour, el, 0, 0, 0, S.tiles, seed);
      B.vert(c[0], y1, c[1], nrm, colour, u(c), slope, 0, 0, S.tiles, seed);
      B.tri(va, va + 1, va + 2);
      if (d) {
        B.vert(d[0], y1, d[1], nrm, colour, u(d), slope, 0, 0, S.tiles, seed);
        B.tri(va, va + 2, va + 3);
      }
    };
    face(q[0], q[1], rb, ra);
    face(q[2], q[3], ra, rb);
    face(q[1], q[2], rb, null);
    face(q[3], q[0], ra, null);
  }

  private pole(B: Builder, id: number, ox: number, oz: number) {
    const land = this.land;
    const p = this.poles, x = p[id * 5], z = p[id * 5 + 1], ux = p[id * 5 + 2], uz = p[id * 5 + 3];
    const y = land.heightAt(x, z) - 0.4;
    const H = 8.2;
    B.prism(x - ox, y, z - oz, 0.14, H, 5, POLE, false);
    // Cross-arm at right angles to the road.
    B.box(x - ox, y + H - 0.5, z - oz, 0.85, 0.05, 0.05, -uz, ux, CONCRETE_DARK);
    // Solid: a thin square post.
    const s = B.solidPos.length / 3, w = 0.16;
    B.solidPos.push(x - ox - w, y, z - oz - w, x - ox + w, y, z - oz - w, x - ox + w, y, z - oz + w, x - ox - w, y, z - oz + w, x - ox - w, y + H, z - oz - w, x - ox + w, y + H, z - oz - w, x - ox + w, y + H, z - oz + w, x - ox - w, y + H, z - oz + w);
    for (let i = 0; i < 4; i++) {
      const a = s + i, b = s + ((i + 1) % 4);
      B.solidIdx.push(a, b, b + 4, a, b + 4, a + 4);
    }
    const next = p[id * 5 + 4];
    if (next < 0) return;
    const nx = p[next * 5], nz = p[next * 5 + 1], nux = p[next * 5 + 2], nuz = p[next * 5 + 3];
    const ny = land.heightAt(nx, nz) - 0.4;
    const SEGS = 5;
    for (const off of [-0.75, 0, 0.75]) {
      const ax = x - uz * off, az = z + ux * off, bx = nx - nuz * off, bz = nz + nux * off;
      const sag = 0.55 + Math.abs(off) * 0.2;
      for (let i = 0; i < SEGS; i++) {
        for (const t of [i / SEGS, (i + 1) / SEGS]) B.wire.push(ax + (bx - ax) * t - ox, y + H - 0.42 + (ny - y) * t - sag * 4 * t * (1 - t), az + (bz - az) * t - oz);
      }
    }
  }

  private shelter(B: Builder, s: number[], ox: number, oz: number) {
    const [x, z, bx, bz] = s; // (bx, bz): unit vector from road to the back of the shelter
    const y = this.land.heightAt(x, z);
    const lx = -bz, lz = bx; // along the road
    const cx = x - ox, cz = z - oz;
    const W = 2.1, D = 0.9, Hh = 2.35;
    // Slab floor, back wall, two side walls, roof, bench.
    B.box(cx, y + 0.06, cz, W + 0.2, 0.12, D + 0.2, lx, lz, CONCRETE);
    B.box(cx + bx * D, y + Hh / 2, cz + bz * D, W, Hh / 2, 0.07, lx, lz, SHELTER, true);
    for (const e of [-1, 1]) B.box(cx + lx * W * e + bx * 0.2, y + Hh / 2, cz + lz * W * e + bz * 0.2, 0.07, Hh / 2, D * 0.75, lx, lz, SHELTER, true);
    B.box(cx - bx * 0.15, y + Hh + 0.07, cz - bz * 0.15, W + 0.35, 0.07, D + 0.45, lx, lz, SHELTER_ROOF);
    B.box(cx + bx * (D - 0.32), y + 0.5, cz + bz * (D - 0.32), W - 0.15, 0.04, 0.2, lx, lz, CONCRETE_DARK);
    // Name board on the roof edge, facing the road.
    const su = (STOP_SIGN % SIGN_COLS) / SIGN_COLS, sv = 1 - Math.floor(STOP_SIGN / SIGN_COLS) / SIGN_ROWS, du = 1 / SIGN_COLS, dv = 1 / SIGN_ROWS;
    const fx = cx - bx * (D + 0.32), fz = cz - bz * (D + 0.32), w = 1.3, y0 = y + Hh + 0.16;
    // Seen from the road, "left" is +l when the back is +b... the board's left edge sits at -l * w for a reader facing +b.
    B.quad([fx + lx * w, y0, fz + lz * w, fx - lx * w, y0, fz - lz * w, fx - lx * w, y0 + 0.65, fz - lz * w, fx + lx * w, y0 + 0.65, fz + lz * w], [-bx, 0, -bz], WHITE, [su, sv - dv, su + du, sv - dv, su + du, sv, su, sv], 0, 0, S.sign, 0);
  }

  /** Everything the town puts on one terrain tile, or null if it is empty country. */
  buildTile(tx: number, tz: number): TownTile | null {
    const key = gkey(tx, tz);
    const ids = this.byTile.get(key), poles = this.polesByTile.get(key), shelters = this.sheltersByTile.get(key);
    if (!ids && !poles && !shelters) return null;
    const B = new Builder();
    const ox = tx * this.tile, oz = tz * this.tile;
    if (ids) for (const id of ids) this.building(B, this.footprints[id], ox, oz);
    if (poles) for (const id of poles) this.pole(B, id, ox, oz);
    if (shelters) for (const s of shelters) this.shelter(B, s, ox, oz);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(B.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(B.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(B.col, 3));
    g.setAttribute('aWall', new THREE.Float32BufferAttribute(B.wall, 4));
    g.setAttribute('aStyle', new THREE.Float32BufferAttribute(B.style, 2));
    g.setIndex(B.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(B.idx, 1) : new THREE.Uint16BufferAttribute(B.idx, 1));
    g.computeBoundingSphere();
    let wires: THREE.BufferGeometry | null = null;
    if (B.wire.length) {
      wires = new THREE.BufferGeometry();
      wires.setAttribute('position', new THREE.Float32BufferAttribute(B.wire, 3));
      wires.computeBoundingSphere();
    }
    return {
      geometry: g,
      wires,
      solid: B.solidIdx.length ? { vertices: new Float32Array(B.solidPos), indices: new Uint32Array(B.solidIdx) } : null,
      triangles: B.idx.length / 3,
      buildings: ids?.length ?? 0,
    };
  }
}

function push<T>(map: Map<number, T[]>, key: number, v: T) {
  const list = map.get(key);
  if (list) list.push(v);
  else map.set(key, [v]);
}
