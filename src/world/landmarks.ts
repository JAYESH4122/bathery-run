import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { atmo } from '../atmosphere/atmosphere';
import type { Land } from './land';
import { siteDistance, siteLocal, siteWorld, type Site } from './sites';
/** The Malayalam face the shop signs load. */
const FONT = 'Bathery Malayalam';

/**
 * The town's landmarks, modelled by hand in code, one builder per place.
 *
 * These are placeholders in the regional style until the owner's reference
 * photos arrive: right kind of building in the right place, not a likeness.
 * Places of worship are walled, closed and quiet; nothing in the game sends
 * the player into them.
 *
 * Plot coordinates: x to the right when facing the building from the road,
 * z back from the middle (the front edge is at -d/2), y up from the levelled ground.
 */

interface Solid { x: number; y: number; z: number; hx: number; hy: number; hz: number }
interface Opt {
  /** The jeep cannot pass through it. */
  solid?: boolean;
  /** Lit from inside after dark, 0..1. */
  glow?: number;
  /** Leave it out where a road runs (bus stands have roads through them). */
  offRoad?: boolean;
}

const GRANITE = 0x8f887c, GRANITE_DARK = 0x6c675f, GRANITE_LIGHT = 0xa8a194;
const WHITE = 0xf4f1e8, CREAM = 0xefe3c6, CONCRETE = 0x9b978d, PAVING = 0x8e8b84;
const TILE = 0xa5543a, GOLD = 0xd4a938, GLASS = 0x232c33, WOOD = 0x4d3220, SHADOW = 0x1b1815;
const RED = 0xa8402e, PINK = 0xe2a3a0, TEAL = 0x3f9c96, YELLOW = 0xe8c04a, GREEN = 0x2f7d5b;
const ROOF_BLUE = 0x5f7a8c, BOARD_BLUE = 0x1f4e8a, BRONZE = 0x4a3a22;

class Kit {
  readonly parts: THREE.BufferGeometry[] = [];
  readonly solids: Solid[] = [];
  /** Where the name board hangs: centre, width and height, facing the road. */
  /** Floodlighting after dark, 0..1, given to every part added while it is set. */
  flood = 0;
  board: { x: number; y: number; z: number; w: number; h: number } | null = null;
  readonly hw: number;
  readonly hd: number;

  constructor(readonly site: Site, private readonly land: Land) {
    this.hw = site.w / 2;
    this.hd = site.d / 2;
  }

  private onRoad(x: number, z: number, reach: number) {
    const [wx, wz] = siteWorld(this.site, x, z);
    return this.land.roads.edgeAt(wx, wz) < reach;
  }

  add(g: THREE.BufferGeometry, colour: number, glow = 0, flat = false) {
    let out = g.index ? g.toNonIndexed() : g;
    if (flat) out.computeVertexNormals();
    const n = out.attributes.position.count;
    const c = new THREE.Color(colour), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    // Negative values mean lit from outside (a floodlit wall) rather than glowing itself.
    out.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(n).fill(glow || -this.flood), 1));
    out.deleteAttribute('uv');
    this.parts.push(out);
  }

  /** A block `w` wide, `h` tall, `d` deep, standing on height `y` at (x, z). */
  box(w: number, h: number, d: number, x: number, y: number, z: number, colour: number, o: Opt = {}) {
    if (o.offRoad && this.onRoad(x, z, Math.max(w, d) / 2 + 1.2)) return false;
    const g = new THREE.BoxGeometry(w, h, d);
    g.translate(x, y + h / 2, z);
    this.add(g, colour, o.glow);
    if (o.solid) this.solids.push({ x, y: y + h / 2, z, hx: w / 2, hy: h / 2, hz: d / 2 });
    return true;
  }

  /** An upright round column; `top` narrows or closes it (0 makes a cone). `axis` lays it on its side. */
  cyl(r: number, h: number, x: number, y: number, z: number, colour: number, o: Opt & { top?: number; seg?: number; axis?: 'x' | 'z' } = {}) {
    if (o.offRoad && this.onRoad(x, z, r + 1.2)) return false;
    const g = new THREE.CylinderGeometry(o.top ?? r, r, h, o.seg ?? 12);
    if (o.axis === 'x') g.rotateZ(Math.PI / 2);
    if (o.axis === 'z') g.rotateX(Math.PI / 2);
    g.translate(x, o.axis ? y + r : y + h / 2, z);
    this.add(g, colour, o.glow);
    if (o.solid) this.solids.push({ x, y: y + h / 2, z, hx: r * 0.8, hy: h / 2, hz: r * 0.8 });
    return true;
  }

  /** The top half of a ball, `squash` times as tall as it is wide. */
  dome(r: number, x: number, y: number, z: number, colour: number, squash = 1) {
    const g = new THREE.SphereGeometry(r, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
    g.scale(1, squash, 1);
    g.translate(x, y, z);
    this.add(g, colour);
  }

  /** A four-sided pointed roof over a `w` by `d` rectangle. */
  pyramid(w: number, d: number, h: number, x: number, y: number, z: number, colour: number) {
    const g = new THREE.ConeGeometry(Math.SQRT1_2, h, 4, 1, true);
    g.rotateY(Math.PI / 4);
    g.scale(w, 1, d);
    g.translate(x, y + h / 2, z);
    this.add(g, colour, 0, true);
  }

  /** A pitched roof with its ridge running front to back. */
  gable(w: number, d: number, h: number, x: number, y: number, z: number, colour: number) {
    const a = w / 2, b = d / 2;
    const v = [
      -a, 0, -b, 0, h, -b, 0, h, b, -a, 0, -b, 0, h, b, -a, 0, b, // left slope
      a, 0, -b, 0, h, b, 0, h, -b, a, 0, -b, a, 0, b, 0, h, b, // right slope
      -a, 0, -b, a, 0, -b, 0, h, -b, // front end
      -a, 0, b, 0, h, b, a, 0, b, // back end
    ];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
    g.translate(x, y, z);
    this.add(g, colour, 0, true);
  }

  /** A round-headed opening set into a wall that faces the road. */
  arch(w: number, h: number, x: number, y: number, z: number, colour: number, glow = 0) {
    const straight = h - w / 2;
    this.box(w, straight, 0.12, x, y, z, colour, { glow });
    const g = new THREE.CylinderGeometry(w / 2, w / 2, 0.12, 12, 1, false, Math.PI / 2, Math.PI);
    g.rotateX(Math.PI / 2);
    g.translate(x, y + straight, z);
    this.add(g, colour, glow);
  }

  /** A straight wall between two plot points, in short lengths so it can stop for a road. */
  wall(x0: number, z0: number, x1: number, z1: number, h: number, colour: number, o: Opt & { cap?: number; t?: number } = {}) {
    const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 3)), t = o.t ?? 0.35;
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n, x = x0 + (x1 - x0) * f, z = z0 + (z1 - z0) * f, l = len / n + 0.01;
      // Walls run down past the ground so a sloping edge never shows a gap.
      if (!this.box(alongX ? l : t, h + 1.5, alongX ? t : l, x, -1.5, z, colour, { solid: true, offRoad: o.offRoad })) continue;
      if (o.cap !== undefined) this.box(alongX ? l : t + 0.12, 0.14, alongX ? t + 0.12 : l, x, h, z, o.cap);
    }
  }

  /** A wall round the whole plot with a gap of `gate` metres in the middle of the front. */
  compound(h: number, colour: number, gate: number, o: Opt & { cap?: number; inset?: number } = {}) {
    const a = this.hw - (o.inset ?? 0.3), b = this.hd - (o.inset ?? 0.3);
    if (gate > 0) {
      this.wall(-a, -b, -gate / 2, -b, h, colour, o);
      this.wall(gate / 2, -b, a, -b, h, colour, o);
    } else this.wall(-a, -b, a, -b, h, colour, o);
    this.wall(a, -b, a, b, h, colour, o);
    this.wall(a, b, -a, b, h, colour, o);
    this.wall(-a, b, -a, -b, h, colour, o);
    return { a, b };
  }

  /** Steps climbing towards +z to height `rise`, ending at z. */
  steps(w: number, rise: number, x: number, z: number, colour: number, count = 4, tread = 0.42) {
    for (let i = 0; i < count; i++) {
      this.box(w, (rise * (i + 1)) / count, tread, x, 0, z - tread / 2 - (count - 1 - i) * tread, colour, { solid: true });
    }
  }

  /** A Latin cross standing on height y. */
  cross(h: number, x: number, y: number, z: number, colour: number, t = 0.28) {
    this.box(t, h, t, x, y, z, colour);
    this.box(h * 0.55, t, t, x, y + h * 0.62, z, colour);
  }

  /** A shade tree: a trunk and a few rounded masses of leaf. `seed` varies its shape. */
  tree(x: number, z: number, h = 7, r = 3, seed = 1) {
    if (this.onRoad(x, z, 1.5)) return;
    const rnd = (n: number) => { const v = Math.sin(seed * 91.7 + n * 47.3 + x * 3.1 + z * 1.7) * 43758.5; return v - Math.floor(v); };
    this.cyl(0.28 + r * 0.04, h * 0.6, x, 0, z, 0x5a4634, { top: 0.18, seg: 7, solid: true });
    const greens = [0x2f6b2c, 0x3a7a30, 0x285c28, 0x44863a];
    for (let i = 0; i < 4; i++) {
      const a = rnd(i) * Math.PI * 2, d = i === 0 ? 0 : r * 0.55, rr = r * (i === 0 ? 0.8 : 0.5 + rnd(i + 9) * 0.25);
      const g = new THREE.IcosahedronGeometry(rr, 1);
      g.scale(1, 0.72, 1);
      g.rotateY(rnd(i + 5) * 3);
      g.translate(x + Math.cos(a) * d, h * 0.62 + rr * 0.45 + (i === 0 ? r * 0.3 : rnd(i + 3) * r * 0.25), z + Math.sin(a) * d);
      this.add(g, greens[i], 0, true);
    }
  }

  /** A coconut palm: a leaning ringed trunk under a crown of drooping fronds. */
  palm(x: number, z: number, h = 9, seed = 1) {
    if (this.onRoad(x, z, 1.5)) return;
    const lean = Math.sin(seed * 12.9 + x) * 0.9, turn = seed * 2.4 + z;
    for (let i = 0; i < 4; i++) {
      const f = i / 4;
      this.cyl(0.2 - f * 0.05, h / 4 + 0.05, x + lean * f * f * 1.6, (h * i) / 4, z + lean * f * f * 0.6, 0x7a6a55, { seg: 6, top: 0.17 - f * 0.05, solid: i === 0 });
    }
    const tx = x + lean * 1.4, tz = z + lean * 0.5;
    for (let i = 0; i < 7; i++) {
      const a = turn + (i / 7) * Math.PI * 2;
      const g = new THREE.BoxGeometry(0.75, 0.05, 3.4);
      g.translate(0, 0, 1.7);
      g.rotateX(0.5 + (i % 2) * 0.22);
      g.rotateY(a);
      g.translate(tx, h, tz);
      this.add(g, i % 2 ? 0x3f7f35 : 0x33702f);
    }
    this.dome(0.4, tx, h - 0.3, tz, 0x5d6b2e);
  }

  /** Flat ground cover: paving, sand or a clipped lawn. */
  ground(w: number, d: number, x: number, z: number, colour: number) {
    this.box(w, 0.04, d, x, 0, z, colour, { offRoad: true });
  }

  /** People wait here, facing the road. */
  readonly waiting: [number, number][] = [];
  wait(x: number, z: number) {
    if (!this.onRoad(x, z, 2)) this.waiting.push([x, z]);
  }

  /** A ready-made mesh (a parked bus), its paint baked in. */
  model(source: THREE.BufferGeometry, tint: number, x: number, z: number, turn: number, size: [number, number, number]) {
    if (this.onRoad(x, z, size[2] / 2 + 1.5)) return;
    const g = source.clone();
    const col = g.attributes.color as THREE.BufferAttribute, paint = g.attributes.aPaint as THREE.BufferAttribute | undefined;
    const t = new THREE.Color(tint);
    if (paint) for (let i = 0; i < col.count; i++) {
      const p = paint.getX(i);
      col.setXYZ(i, col.getX(i) * (1 + (t.r - 1) * p), col.getY(i) * (1 + (t.g - 1) * p), col.getZ(i) * (1 + (t.b - 1) * p));
    }
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(name)) g.deleteAttribute(name);
    g.rotateY(turn);
    g.translate(x, 0.05, z);
    g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(col.count), 1));
    this.parts.push(g);
    const side = Math.abs(Math.sin(turn)) > 0.5;
    this.solids.push({ x, y: size[1] / 2, z, hx: (side ? size[2] : size[0]) / 2, hy: size[1] / 2, hz: (side ? size[0] : size[2]) / 2 });
  }
}

/**
 * A granite temple in the Vijayanagara manner: an open pillared porch, a closed
 * hall and a square sanctum in one line on a moulded platform, flat-roofed, in a
 * walled lawn.
 */
function jain(k: Kit) {
  const { hw, hd } = k;
  k.compound(1.1, GRANITE_DARK, 5, { cap: GRANITE_LIGHT });
  for (const sx of [-1, 1]) k.box(0.8, 1.9, 0.8, sx * 2.9, 0, -hd + 0.3, GRANITE, { solid: true });
  for (const sx of [-1, 1]) k.box(0.3, 0.3, 0.3, sx * 2.9, 1.9, -hd + 0.3, 0xffe2a8, { glow: 1 });
  const z0 = -hd + 11, L = 26, W = 12, T = 1.25;
  k.flood = 0.2;
  k.box(3, 0.05, z0 - 1.7 + hd, 0, 0, (z0 - 1.7 - hd) / 2, GRANITE_LIGHT);
  // The platform, with a wider footing course and a moulding under its edge.
  k.box(W + 1.2, 0.35, L + 1.2, 0, 0, z0 + L / 2, GRANITE_DARK, { solid: true });
  k.box(W, T - 0.35, L, 0, 0.35, z0 + L / 2, GRANITE, { solid: true });
  k.box(W + 0.3, 0.14, L + 0.3, 0, T - 0.14, z0 + L / 2, GRANITE_LIGHT);
  k.steps(4, T, 0, z0 - 0.6, GRANITE_LIGHT);
  // Porch: twelve square pillars with bases and capitals under a stone slab.
  for (const x of [-4.5, -1.5, 1.5, 4.5]) for (const z of [1.2, 4.6, 8]) {
    k.box(0.8, 0.35, 0.8, x, T, z0 + z, GRANITE_DARK);
    k.box(0.5, 2.6, 0.5, x, T + 0.35, z0 + z, GRANITE, { solid: true });
    k.box(0.9, 0.3, 0.9, x, T + 2.95, z0 + z, GRANITE_LIGHT);
  }
  k.box(12.4, 0.45, 9.2, 0, T + 3.25, z0 + 4.6, GRANITE);
  k.box(12.9, 0.16, 9.7, 0, T + 3.7, z0 + 4.6, GRANITE_DARK);
  // Hall: plain walls broken by pilasters, one doorway.
  const hz = z0 + 13.4;
  k.box(10.6, 3.6, 9.6, 0, T, hz, GRANITE, { solid: true });
  k.box(10.8, 0.3, 9.8, 0, T, hz, GRANITE_DARK);
  for (const sx of [-1, 1]) for (let i = 0; i < 5; i++) k.box(0.3, 3.6, 0.5, sx * 5.4, T, hz - 4 + i * 2, GRANITE_LIGHT);
  k.box(2.4, 2.9, 0.16, 0, T, hz - 4.83, GRANITE_LIGHT);
  k.box(1.5, 2.4, 0.2, 0, T, hz - 4.85, SHADOW);
  k.box(11.2, 0.4, 10.2, 0, T + 3.6, hz, GRANITE);
  k.box(11.5, 0.16, 10.5, 0, T + 4, hz, GRANITE_DARK);
  // Sanctum: taller, with a roof of stepped slabs.
  const sz = z0 + 21.8;
  k.box(7.4, 4.2, 7.2, 0, T, sz, GRANITE, { solid: true });
  k.box(7.6, 0.3, 7.4, 0, T, sz, GRANITE_DARK);
  [8, 6, 4, 2].forEach((w, i) => k.box(w, 0.44, w - 0.2, 0, T + 4.2 + i * 0.44, sz, i % 2 ? GRANITE_LIGHT : GRANITE));
  k.flood = 0;
  k.tree(-hw + 5, -hd + 7, 8, 3.6, 1);
  k.tree(hw - 5, hd - 8, 7, 3.2, 2);
  k.tree(-hw + 5, hd - 6, 6.5, 3, 3);
  for (const sx of [-1, 1]) for (let z = z0 + 2; z < z0 + L; z += 6) k.box(1.4, 0.5, 1.4, sx * 9, 0, z, 0x356a2c);
  // The protected-monument board by the gate.
  for (const dx of [-0.8, 0.8]) k.box(0.08, 1.9, 0.08, 6 + dx, 0, -hd + 3, CONCRETE);
  k.box(2.5, 1.2, 0.06, 6, 0.85, -hd + 3, BOARD_BLUE, { solid: true });
  k.board = { x: 6, y: 1.45, z: -hd + 2.92, w: 2.4, h: 1.1 };
}

/** The bus stand: a concrete yard, a two-storey block of offices over shops, and a long shelter with benches. */
function busStand(k: Kit, bus?: THREE.BufferGeometry) {
  const { hw, hd } = k, W = k.site.w - 6;
  k.box(k.site.w, 0.05, k.site.d, 0, 0, 0, PAVING);
  // Ground floor: shuttered shops behind a verandah.
  k.box(W, 3.8, 6, 0, 0, hd - 5, CREAM, { solid: true });
  for (let x = -W / 2 + 2.6; x < W / 2 - 2; x += 5) {
    k.box(4.2, 2.9, 0.1, x, 0.05, hd - 8.04, x > -1 && x < 4 ? SHADOW : 0x7d858a);
    k.box(0.4, 3.8, 0.4, x - 2.5, 0, hd - 11.6, CREAM, { solid: true });
  }
  k.box(0.4, 3.8, 0.4, W / 2 - 0.2, 0, hd - 11.6, CREAM, { solid: true });
  k.box(W, 0.35, 10, 0, 3.8, hd - 7, CONCRETE);
  // First floor: offices with a painted balcony rail and a row of windows that light up.
  k.box(W, 3.4, 7, 0, 4.15, hd - 5.5, CREAM);
  for (let x = -W / 2 + 1.8; x < W / 2 - 1; x += 2.6) k.box(1.4, 1.5, 0.1, x, 5.1, hd - 9.04, GLASS, { glow: 0.85 });
  k.box(W, 0.9, 0.15, 0, 4.15, hd - 11.9, YELLOW);
  k.box(W + 0.6, 0.3, 7.6, 0, 7.55, hd - 5.5, CONCRETE);
  k.box(W + 0.6, 0.5, 0.2, 0, 7.85, hd - 9.2, CREAM);
  k.cyl(1, 1.6, W / 2 - 2.5, 7.85, hd - 4, 0x1c1c1e);
  k.box(12, 1.3, 0.15, 0, 6.7, hd - 9.12, BOARD_BLUE);
  k.board = { x: 0, y: 7.05, z: hd - 9.36, w: 10, h: 0.9 };
  // The shelter: a kerbed platform, two rows of posts, a tin roof, benches.
  const zc = hd - 20, L = W - 4;
  k.box(L, 0.2, 6, 0, 0.05, zc, 0xb5b0a4, { solid: true, offRoad: true });
  for (let x = -L / 2 + 0.6; x <= L / 2 - 0.5; x += 4.4) {
    for (const dz of [-2.4, 2.4]) {
      k.box(0.3, 4.05, 0.3, x, 0.25, zc + dz, WHITE, { solid: true, offRoad: true });
      k.box(0.34, 1, 0.34, x, 0.25, zc + dz, YELLOW, { offRoad: true });
    }
    if (k.box(2.4, 0.45, 0.5, x + 2.2, 0.25, zc, WOOD, { offRoad: true, solid: true })) k.box(2.4, 0.5, 0.08, x + 2.2, 0.7, zc + 0.21, WOOD);
    k.wait(x + 1.4, zc - 3.5);
  }
  k.box(L + 1.2, 0.16, 7.4, 0, 4.3, zc, ROOF_BLUE, { offRoad: true });
  k.box(L + 1.2, 0.3, 0.7, 0, 4.4, zc, 0x4d6676, { offRoad: true });
  // Buses waiting in the bays.
  if (bus) {
    k.model(bus, 0x2b6cb0, -L / 2 + 5, zc - 9.5, 0, [2.4, 3.1, 9.6]);
    k.model(bus, 0xb03a2e, -L / 2 + 10.5, zc - 9.5, 0, [2.4, 3.1, 9.6]);
  }
  k.tree(-hw + 3, -hd + 12, 8, 3.6, 7);
  // The timekeeper's booth, yard lights, and walls on the three closed sides.
  if (k.box(2.4, 2.7, 2.4, hw - 4, 0.05, zc - 6, YELLOW, { solid: true, offRoad: true })) {
    k.box(1.4, 0.9, 0.1, hw - 4, 1.3, zc - 7.24, GLASS, { glow: 1 });
    k.box(2.8, 0.15, 2.8, hw - 4, 2.75, zc - 6, ROOF_BLUE);
  }
  for (const x of [-hw + 3, hw - 3]) for (const z of [zc - 13, zc - 26]) {
    if (!k.cyl(0.14, 9, x, 0, z, CONCRETE, { solid: true, offRoad: true })) continue;
    k.box(1.8, 0.22, 0.6, x, 9, z, WHITE, { glow: 1 });
  }
  k.wall(-hw + 0.3, hd - 0.3, hw - 0.3, hd - 0.3, 2.2, CREAM);
  for (const sx of [-1, 1]) k.wall(sx * (hw - 0.3), hd - 0.3, sx * (hw - 0.3), -hd + 6, 2.2, CREAM, { offRoad: true });
}

/**
 * The state transport station: a long white block with a red band and a taller
 * office in the middle, a wide platform roof, a workshop shed, and red buses.
 */
function depot(k: Kit, bus?: THREE.BufferGeometry) {
  const { hw, hd } = k, RED_BAND = 0xb5332a, W = Math.min(k.site.w - 26, 56), cx = 9;
  k.box(k.site.w, 0.05, k.site.d, 0, 0, 0, PAVING);
  // The long block: booking counters and waiting hall behind a verandah.
  k.box(W, 4.2, 7, cx, 0, hd - 5.5, WHITE, { solid: true });
  k.box(W + 0.1, 0.7, 7.1, cx, 3.5, hd - 5.5, RED_BAND);
  for (let x = cx - W / 2 + 2.4; x < cx + W / 2 - 1.5; x += 4) {
    const middle = Math.abs(x - cx) < 6;
    k.box(2.6, middle ? 2.6 : 1.5, 0.1, x, middle ? 0.05 : 1.3, hd - 9.04, middle ? SHADOW : GLASS, { glow: middle ? 0 : 0.8 });
  }
  k.box(W + 0.8, 0.3, 11, cx, 4.2, hd - 7.5, CONCRETE);
  for (let x = cx - W / 2 + 0.3; x <= cx + W / 2; x += (W - 0.6) / 10) k.box(0.4, 4.2, 0.4, x, 0, hd - 12.6, WHITE, { solid: true });
  // The office over the middle, with the name across it.
  k.box(18, 3.6, 7, cx, 4.5, hd - 5.5, WHITE);
  k.box(18.1, 0.6, 7.1, cx, 7.5, hd - 5.5, RED_BAND);
  for (let x = cx - 7.2; x <= cx + 7.3; x += 2.4) k.box(1.4, 1.4, 0.1, x, 5.1, hd - 9.04, GLASS, { glow: 0.85 });
  k.box(18.6, 0.3, 7.6, cx, 8.1, hd - 5.5, CONCRETE);
  k.board = { x: cx, y: 9.1, z: hd - 9.1, w: 12, h: 1.3 };
  for (const dx of [-5, 5]) k.box(0.15, 0.6, 0.15, cx + dx, 8.4, hd - 9.1, CONCRETE);
  k.cyl(1.1, 1.7, cx + 6.5, 8.4, hd - 4, 0x1c1c1e);
  // The platform: a kerbed island under a wide roof, benches down the middle.
  const zc = hd - 21, L = W - 6;
  k.box(L, 0.2, 7, cx, 0.05, zc, 0xb5b0a4, { solid: true, offRoad: true });
  for (let x = cx - L / 2 + 0.6; x <= cx + L / 2 - 0.5; x += 5) {
    for (const dz of [-2.9, 2.9]) {
      k.box(0.32, 4.6, 0.32, x, 0.25, zc + dz, WHITE, { solid: true, offRoad: true });
      k.box(0.36, 1, 0.36, x, 0.25, zc + dz, RED_BAND, { offRoad: true });
    }
    if (k.box(2.6, 0.45, 0.5, x + 2.5, 0.25, zc, WOOD, { offRoad: true, solid: true })) k.box(2.6, 0.5, 0.08, x + 2.5, 0.7, zc + 0.21, WOOD);
    k.wait(x + 1.6, zc - 4.1);
    // Bay numbers hang from the front edge.
    k.box(0.9, 0.5, 0.08, x + 2.5, 4.2, zc - 3.9, YELLOW, { offRoad: true });
  }
  k.box(L + 1.4, 0.18, 9, cx, 4.85, zc, 0x8c9296, { offRoad: true });
  k.box(L + 1.4, 0.35, 0.8, cx, 4.95, zc, 0x70777b, { offRoad: true });
  // Buses in the bays, noses out.
  if (bus) [RED_BAND, 0xe6e1d5, RED_BAND, 0x2e7d4f].forEach((tint, i) => k.model(bus, tint, cx - L / 2 + 5 + i * 10, zc - 10.5, 0, [2.4, 3.1, 9.6]));
  // The workshop: a tall open-fronted shed on the left, a bus under repair inside.
  const gx = -hw + 10, gz = hd - 16;
  if (k.box(14, 0.12, 18, gx, 0.05, gz, 0x6f6c66, { offRoad: true })) {
    k.box(0.3, 6, 18, gx - 7, 0, gz, 0xbfc3c2, { solid: true });
    k.box(14, 6, 0.3, gx, 0, gz + 9, 0xbfc3c2, { solid: true });
    for (const dz of [-8.8, 0, 8.8]) k.box(0.35, 6, 0.35, gx + 6.8, 0, gz + dz, CONCRETE, { solid: true });
    k.gable(15, 19, 1.6, gx, 6, gz, 0x7e868a);
    k.box(13.6, 0.25, 0.25, gx, 5.6, gz - 8.9, RED_BAND);
    if (bus) k.model(bus, RED_BAND, gx - 2, gz + 2, 0, [2.4, 3.1, 9.6]);
    k.cyl(0.45, 0.9, gx + 4, 0.1, gz + 7, 0x2c5a8c, { solid: true });
    k.cyl(0.45, 0.9, gx + 5.1, 0.1, gz + 7, 0x2c5a8c);
    k.box(0.5, 1.5, 0.4, gx + 4.5, 0.1, gz - 9.6, 0xd9d4c4, { solid: true, offRoad: true });
  }
  for (const z of [-hd + 14, -hd + 28]) k.tree(hw - 3.5, z, 8.5, 3.8, z);
  // Enquiry booth, yard lights, and walls on the three closed sides.
  if (k.box(2.6, 2.7, 2.6, hw - 6, 0.05, zc - 8, WHITE, { solid: true, offRoad: true })) {
    k.box(2.7, 0.5, 2.7, hw - 6, 2.2, zc - 8, RED_BAND);
    k.box(1.5, 0.9, 0.1, hw - 6, 1.2, zc - 9.34, GLASS, { glow: 1 });
    k.box(3, 0.15, 3, hw - 6, 2.75, zc - 8, CONCRETE);
  }
  for (const x of [-hw + 4, 0, hw - 4]) for (const z of [zc - 16, zc - 30]) {
    if (!k.cyl(0.15, 10, x, 0, z, CONCRETE, { solid: true, offRoad: true })) continue;
    k.box(2, 0.22, 0.6, x, 10, z, WHITE, { glow: 1 });
  }
  k.wall(-hw + 0.3, hd - 0.3, hw - 0.3, hd - 0.3, 2.4, WHITE, { cap: RED_BAND, offRoad: true });
  for (const sx of [-1, 1]) k.wall(sx * (hw - 0.3), hd - 0.3, sx * (hw - 0.3), -hd + 8, 2.4, WHITE, { cap: RED_BAND, offRoad: true });
}

/** A Kerala cathedral: stepped white front between two bell towers, a long tiled nave with lower aisles, a domed apse. */
function church(k: Kit) {
  const { hw, hd } = k, fz = -hd + 14, L = 28;
  k.compound(1.6, WHITE, 6, { cap: CREAM });
  for (const sx of [-1, 1]) {
    k.box(0.9, 2.4, 0.9, sx * 3.45, 0, -hd + 0.3, WHITE, { solid: true });
    k.pyramid(1.1, 1.1, 0.6, sx * 3.45, 2.4, -hd + 0.3, TILE);
    k.box(0.3, 0.3, 0.3, sx * 3.45, 1.9, -hd - 0.12, 0xffe2a8, { glow: 1 });
  }
  k.box(6, 0.05, fz - 3 + hd, 0, 0, (fz - 3 - hd) / 2, 0xb9b2a2);
  k.board = { x: 8.2, y: 0.95, z: -hd + 0.1, w: 4.4, h: 1 };
  // Nave and aisles.
  k.box(11, 9, L, 0, 0, fz + L / 2, WHITE, { solid: true });
  k.gable(12, L + 0.6, 3.6, 0, 9, fz + L / 2, TILE);
  for (const sx of [-1, 1]) {
    k.box(4.5, 5, L - 2, sx * 7.75, 0, fz + L / 2 + 1, WHITE, { solid: true });
    k.box(4.9, 0.3, L - 1.6, sx * 7.75, 5, fz + L / 2 + 1, TILE);
    for (let z = fz + 4.5; z < fz + L - 1; z += 4.3) {
      k.box(0.1, 2.4, 1.1, sx * 10.03, 1.4, z, GLASS, { glow: 0.7 });
      k.box(0.14, 0.2, 1.5, sx * 10.03, 3.8, z, CREAM);
      k.box(0.1, 1.3, 0.9, sx * 5.53, 6.4, z, GLASS, { glow: 0.5 });
    }
  }
  // The front: a tall screen wall stepping up to a cross.
  k.flood = 0.3;
  k.box(13, 11, 1.4, 0, 0, fz - 0.7, CREAM, { solid: true });
  [[9, 2, 11], [5.5, 1.8, 13], [2.4, 1.4, 14.8]].forEach(([w, h, y]) => k.box(w, h, 1.4, 0, y, fz - 0.7, CREAM));
  k.cross(2.6, 0, 16.2, fz - 0.7, GOLD);
  for (const y of [5.2, 10.8]) k.box(13.4, 0.3, 1.7, 0, y, fz - 0.7, WHITE);
  for (const x of [-6.2, -2.6, 2.6, 6.2]) k.box(0.5, 11, 0.3, x, 0, fz - 1.5, WHITE);
  k.arch(2.6, 4.2, 0, 0.9, fz - 1.42, WOOD);
  for (const sx of [-1, 1]) k.arch(1.4, 2.8, sx * 4.4, 0.9, fz - 1.42, WOOD);
  k.cyl(1.25, 0.12, 0, 6.6, fz - 1.42, 0x9fc3d6, { axis: 'z', glow: 0.4, seg: 16 });
  k.steps(9, 0.9, 0, fz - 1.4, 0xb9b2a2, 3);
  // Bell towers.
  for (const sx of [-1, 1]) {
    const x = sx * 8.6, z = fz + 1;
    k.box(4, 14, 4, x, 0, z, WHITE, { solid: true });
    k.box(4.5, 0.3, 4.5, x, 9.2, z, CREAM);
    k.box(4.5, 0.3, 4.5, x, 14, z, CREAM);
    k.box(1.4, 2.4, 4.06, x, 10.4, z, SHADOW);
    k.box(4.06, 2.4, 1.4, x, 10.4, z, SHADOW);
    k.pyramid(4.4, 4.4, 3.4, x, 14.3, z, TILE);
    k.cross(1.5, x, 17.5, z, GOLD, 0.18);
  }
  k.flood = 0;
  // Apse.
  k.cyl(5, 7.6, 0, 0, fz + L, WHITE, { seg: 16 });
  k.solids.push({ x: 0, y: 3.8, z: fz + L + 1.2, hx: 4, hy: 3.8, hz: 3.4 });
  k.dome(5.1, 0, 7.6, fz + L, TILE, 0.55);
  k.ground(14, fz - 2 + hd, 0, (fz - 2 - hd) / 2 - 0.5, 0xb4ad9c);
  for (const sx of [-1, 1]) {
    k.palm(sx * (hw - 4.6), -hd + 6, 10, sx + 2);
    k.palm(sx * (hw - 4.6), -hd + 22, 11, sx + 5);
    k.tree(sx * (hw - 3.5), hd - 7, 7, 3, sx + 8);
  }
  // In the forecourt: a stone cross on a stepped base, and the flag mast.
  [2.4, 1.7, 1].forEach((w, i) => k.box(w, 0.4, w, -6, i * 0.4, -hd + 6.5, GRANITE_LIGHT, { solid: i === 0 }));
  k.cross(3.2, -6, 1.2, -hd + 6.5, GRANITE, 0.34);
  k.cyl(0.12, 11, 6, 0, -hd + 6.5, GOLD, { solid: true });
  k.cyl(0.3, 0.3, 6, 11, -hd + 6.5, GOLD, { top: 0.05 });
}

/** An Amman temple in the Tamil style: striped walls, a tiered gate tower, a pillared hall and a shrine under a small tower. */
function temple(k: Kit) {
  const { hw, hd } = k;
  const { a, b } = k.compound(2.6, WHITE, 0, { cap: RED });
  // Red and white stripes along the front and side walls.
  for (let x = -a + 0.5; x < a; x += 2) if (Math.abs(x) > 5.2) k.box(1, 2.6, 0.04, x, 0, -b - 0.19, RED);
  for (const sx of [-1, 1]) for (let z = -b + 0.5; z < b; z += 2) k.box(0.04, 2.6, 1, sx * (a + 0.19), 0, z, RED);
  k.board = { x: 9.5, y: 1.5, z: -hd + 0.08, w: 5.2, h: 1.2 };
  // The gate tower, its doors shut.
  k.flood = 0.32;
  const gz = -hd + 2.6;
  for (const sx of [-1, 1]) k.box(2.8, 5, 5, sx * 3.1, 0, gz, CREAM, { solid: true });
  k.box(9, 1, 5, 0, 4, gz, CREAM);
  k.box(3.4, 4, 0.3, 0, 0, gz - 1.6, WOOD, { solid: true });
  k.box(9.4, 0.22, 5.4, 0, 5, gz, RED);
  [CREAM, PINK, TEAL, YELLOW].forEach((c, i) => {
    const w = 8.6 - 1.35 * i, d = 4.6 - 0.8 * i, y = 5.2 + 1.75 * i;
    k.box(w, 1.6, d, 0, y, gz, c);
    k.box(w + 0.3, 0.16, d + 0.3, 0, y + 1.6, gz, WHITE);
    k.box(0.9, 1, d + 0.08, 0, y + 0.3, gz, SHADOW);
    for (const sx of [-1, 1]) k.box(0.3, 1.6, d + 0.06, sx * (w / 2 - 0.5), y, gz, RED);
  });
  k.cyl(1.15, 3.6, 0, 12.2, gz, RED, { axis: 'x', seg: 14 });
  for (const x of [-1.2, 0, 1.2]) k.cyl(0.16, 0.8, x, 14.4, gz, GOLD, { top: 0.02, seg: 8 });
  k.flood = 0;
  // The yard is swept sand, with a peepal on a stone platform and palms along the back wall.
  k.ground(k.site.w - 1.4, k.site.d - 1.4, 0, 0, 0xc9b48c);
  k.cyl(3, 0.7, -hw + 10, 0, -hd + 16, GRANITE, { seg: 10, solid: true });
  k.tree(-hw + 10, -hd + 16, 10, 5, 4);
  k.tree(hw - 9, -hd + 20, 8, 4, 6);
  for (let x = -hw + 6; x < hw - 4; x += 11) k.palm(x, hd - 4, 10 + (x % 3), x);
  // In the yard: the flagstaff and the lamp tower.
  k.box(1.4, 0.8, 1.4, 0, 0, -hd + 12, GRANITE, { solid: true });
  k.cyl(0.14, 10, 0, 0.8, -hd + 12, GOLD);
  k.cyl(0.34, 0.3, 0, 10.8, -hd + 12, GOLD, { top: 0.04 });
  k.box(1.6, 0.6, 1.6, 0, 0, -hd + 17, GRANITE, { solid: true });
  k.cyl(0.12, 4.4, 0, 0.6, -hd + 17, BRONZE);
  for (let i = 0; i < 7; i++) {
    k.cyl(1 - 0.11 * i, 0.1, 0, 0.9 + i * 0.58, -hd + 17, BRONZE, { seg: 16 });
    // The row of wick flames on each tier.
    k.cyl(1 - 0.11 * i, 0.07, 0, 1 + i * 0.58, -hd + 17, 0xffc56a, { seg: 16, top: 0.86 - 0.11 * i, glow: 0.9 });
  }
  // The hall: a pillared front, flat roof with a red band.
  const hz = -hd + 31.5;
  k.box(15, 0.5, 19, 0, 0, hz, GRANITE, { solid: true });
  k.steps(5, 0.5, 0, hz - 9.5, GRANITE_LIGHT, 2);
  k.box(14, 4.2, 14, 0, 0.5, hz + 2, CREAM, { solid: true });
  for (let x = -6; x <= 6; x += 3) {
    k.box(0.45, 4.2, 0.45, x, 0.5, hz - 8.6, CREAM, { solid: true });
    k.box(0.5, 1, 0.5, x, 0.5, hz - 8.6, RED);
  }
  k.box(15.2, 0.35, 19.2, 0, 4.7, hz, WHITE);
  k.box(15.3, 0.5, 19.3, 0, 5.05, hz, RED);
  k.box(14.7, 0.06, 18.7, 0, 5.52, hz, 0xd8d3c6);
  k.box(2, 2.8, 0.1, 0, 0.5, hz - 5.04, WOOD);
  for (const x of [-4.6, 4.6]) k.box(1.2, 1.5, 0.1, x, 1.7, hz - 5.04, GLASS, { glow: 0.6 });
  // The shrine behind it, under a three-tiered tower with a finial.
  k.flood = 0.22;
  const sz = -hd + 45;
  k.box(8, 5, 8, 0, 0.5, sz, CREAM, { solid: true });
  k.box(8.3, 0.3, 8.3, 0, 5.5, sz, RED);
  [PINK, TEAL, YELLOW].forEach((c, i) => {
    k.box(7 - 1.6 * i, 1.3, 7 - 1.6 * i, 0, 5.8 + 1.4 * i, sz, c);
    k.box(7.3 - 1.6 * i, 0.12, 7.3 - 1.6 * i, 0, 7.1 + 1.4 * i, sz, WHITE);
  });
  k.dome(1.7, 0, 10, sz, RED, 0.9);
  k.cyl(0.18, 0.9, 0, 11.4, sz, GOLD, { top: 0.02, seg: 8 });
  k.flood = 0;
  // Two small side shrines.
  for (const sx of [-1, 1]) {
    k.box(3, 2.6, 3, sx * (hw - 9), 0, -hd + 40, CREAM, { solid: true });
    k.pyramid(3.5, 3.5, 1.7, sx * (hw - 9), 2.6, -hd + 40, RED);
    k.box(1, 1.7, 0.1, sx * (hw - 9), 0.2, -hd + 38.46, SHADOW);
  }
}

/** A small town mosque: a white hall under a green dome, an arched porch, two slim minarets. */
function mosque(k: Kit) {
  const { hw, hd } = k, s = Math.min(1.25, Math.min(k.site.w, k.site.d) / 20);
  const m = (v: number) => v * s;
  k.compound(1.5, WHITE, m(4), { cap: GREEN });
  k.board = { x: m(2) + 2.1, y: 0.88, z: -hd + 0.1, w: 3.6, h: 0.85 };
  k.ground(k.site.w - 1.2, k.site.d - 1.2, 0, 0, 0xbdb7a8);
  k.palm(-hw + 2.2, -hd + 3, 8, 3);
  k.palm(hw - 2.2, hd - 3, 9, 5);
  k.flood = 0.3;
  const cz = m(1.5), H = m(6);
  k.box(m(11), H, m(11), 0, 0, cz, WHITE, { solid: true });
  k.box(m(11.2), 0.5, m(11.2), 0, H - 0.5, cz, GREEN);
  k.cyl(m(3), 1.2, 0, H, cz, WHITE, { seg: 16 });
  k.dome(m(3), 0, H + 1.2, cz, GREEN, 1.05);
  k.cyl(0.07, 1.3, 0, H + 1.2 + m(3.1), cz, GOLD);
  // Porch: four posts, a beam, a flat roof with a green edge.
  const pz = cz - m(5.5);
  for (const x of [-5.2, -1.8, 1.8, 5.2]) k.box(0.45, 3.4, 0.45, m(x), 0, pz - m(2.3), WHITE, { solid: true });
  k.box(m(11), 0.9, 0.5, 0, 3.4, pz - m(2.3), WHITE);
  k.box(m(11), 0.25, m(2.8), 0, 4.3, pz - m(1.3), WHITE);
  k.box(m(11.2), 0.2, 0.6, 0, 4.55, pz - m(2.4), GREEN);
  k.arch(m(1.8), 3.2, 0, 0, pz - 0.06, WOOD);
  for (const x of [-3.6, 3.6]) k.arch(m(1.1), 2.3, m(x), 1.1, pz - 0.06, GLASS, 0.7);
  for (const sx of [-1, 1]) for (const dz of [-3, 0, 3]) k.box(0.1, 2.2, m(1.1), sx * (m(5.5) + 0.03), 1.6, cz + m(dz), GLASS, { glow: 0.7 });
  // Minarets.
  for (const sx of [-1, 1]) {
    const x = sx * m(6.4), z = pz - m(1.4);
    k.box(m(1.5), 3, m(1.5), x, 0, z, WHITE, { solid: true });
    k.cyl(m(0.55), m(8), x, 3, z, WHITE, { seg: 10 });
    k.cyl(m(0.95), 0.3, x, 3 + m(6.4), z, GREEN, { seg: 10 });
    k.cyl(m(0.6), m(1.7), x, 3 + m(8), z, GREEN, { top: 0.02, seg: 10 });
    k.cyl(0.05, 0.8, x, 3 + m(9.7), z, GOLD);
  }
  k.box(m(4), 0.05, hd + pz - m(2.6), 0, 0, (-hd + pz - m(2.6)) / 2, 0xb9b2a2);
}

/** The municipal ground: a marked football pitch, goals, a covered stand of concrete steps, floodlights. */
function stadium(k: Kit) {
  const { hw, hd } = k;
  k.compound(1.4, 0xd9d0b8, 8, { cap: CONCRETE, offRoad: true });
  k.board = { x: 8.4, y: 0.75, z: -hd + 0.1, w: 5.6, h: 1.1 };
  const fw = Math.min(k.site.w - 22, 46), fl = Math.min(k.site.d - 22, 72), px = -3;
  const line = (w: number, d: number, x: number, z: number) => k.box(w, 0.05, d, px + x, 0, z, WHITE);
  line(fw, 0.14, 0, -fl / 2); line(fw, 0.14, 0, fl / 2); line(fw, 0.14, 0, 0);
  line(0.14, fl, -fw / 2, 0); line(0.14, fl, fw / 2, 0);
  for (let i = 0; i < 20; i++) {
    const t = (i / 20) * Math.PI * 2;
    const g = new THREE.BoxGeometry(2.9, 0.05, 0.14);
    g.rotateY(-t - Math.PI / 2);
    g.translate(px + Math.cos(t) * 9.15, 0.025, Math.sin(t) * 9.15);
    k.add(g, WHITE);
  }
  for (const s of [-1, 1]) {
    const z = (s * fl) / 2;
    line(22, 0.14, 0, z - s * 12); line(0.14, 12, -11, z - s * 6); line(0.14, 12, 11, z - s * 6);
    for (const x of [-3.66, 3.66]) k.box(0.12, 2.44, 0.12, px + x, 0, z, WHITE, { solid: true });
    k.box(7.44, 0.12, 0.12, px, 2.44, z, WHITE);
    for (const x of [-3.66, 3.66]) k.box(0.06, 0.06, 1.8, px + x, 2.44, z + s * 0.9, WHITE);
    k.box(7.44, 0.06, 0.06, px, 2.44, z + s * 1.8, WHITE);
  }
  // The stand, down the right-hand touchline.
  const x0 = px + fw / 2 + 4, SL = Math.min(40, fl - 10);
  for (let i = 0; i < 5; i++) k.box(0.9, 0.45 * (i + 1), SL, x0 + 0.45 + 0.9 * i, 0, 0, i % 2 ? 0xa9a59b : CONCRETE, { solid: true });
  k.box(0.25, 5.4, SL, x0 + 4.65, 0, 0, 0xd9d0b8, { solid: true });
  for (let z = -SL / 2 + 0.4; z <= SL / 2; z += (SL - 0.8) / 8) k.box(0.2, 5.2, 0.2, x0 + 0.2, 0, z, WHITE, { solid: true });
  k.box(5.6, 0.14, SL + 1, x0 + 2.2, 5.3, 0, ROOF_BLUE);
  for (let z = -hd + 10; z < hd - 12; z += 13) k.tree(-hw + 3.5, z, 7.5, 3.2, z);
  // Floodlights and a small pavilion.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const x = sx * (hw - 3), z = sz * (hd - 4);
    if (!k.cyl(0.22, 15, x, 0, z, CONCRETE, { solid: true, offRoad: true })) continue;
    k.box(2.4, 1.4, 0.3, x, 15, z, WHITE, { glow: 1 });
  }
  k.box(8, 3.2, 5, -hw + 7, 0, hd - 5, CREAM, { solid: true, offRoad: true });
  k.pyramid(9, 6, 1.8, -hw + 7, 3.2, hd - 5, TILE);
  k.box(1.3, 2.2, 0.1, -hw + 7, 0, hd - 7.54, WOOD);
}

let material: THREE.MeshStandardMaterial | null = null;
function landmarkMaterial() {
  if (material) return material;
  material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLamp = atmo.uLamp;
    shader.uniforms.uWet = atmo.uWet;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aGlow;\nvarying float vGlow;\nvarying vec3 vMark;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;\nvMark = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform float uLamp; uniform float uWet;
        varying float vGlow; varying vec3 vMark;
        float mHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float mNoise(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(mHash(i), mHash(i + vec3(1, 0, 0)), f.x), mix(mHash(i + vec3(0, 1, 0)), mHash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(mHash(i + vec3(0, 0, 1)), mHash(i + vec3(1, 0, 1)), f.x), mix(mHash(i + vec3(0, 1, 1)), mHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          // Weathering: broad patches, fine grain close up, and rain streaks that darken walls from the top.
          float md = length(vMark - cameraPosition);
          float patchy = mNoise(vMark * 0.45);
          float grain = mNoise(vMark * 6.0) * smoothstep(60.0, 6.0, md);
          float streak = mNoise(vec3(vMark.x * 1.6, vMark.y * 0.12, vMark.z * 1.6));
          float lit = step(0.01, vGlow);
          diffuseColor.rgb *= 1.0 - (1.0 - lit) * (0.16 * patchy + 0.1 * grain + 0.1 * smoothstep(0.55, 0.9, streak));
          diffuseColor.rgb *= 1.0 - 0.22 * uWet * (1.0 - lit);
        }`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.8, 0.5) * max(vGlow, 0.0) * uLamp * 1.5 + diffuseColor.rgb * vec3(1.0, 0.82, 0.6) * uLamp * (0.07 + max(-vGlow, 0.0));',
      );
  };
  return material;
}

interface Physics {
  rapier: { ColliderDesc: { cuboid(hx: number, hy: number, hz: number): { setTranslation(x: number, y: number, z: number): unknown; setRotation(q: { x: number; y: number; z: number; w: number }): unknown } } };
  world: { createCollider(desc: unknown): unknown };
}

/** The names in Malayalam, for the boards. */
const MALAYALAM: Record<Site['kind'], string> = {
  jain: 'ജൈന ക്ഷേത്രം',
  busstand: 'ടൗൺ ബസ് സ്റ്റാൻഡ്',
  church: 'സെന്റ് മേരീസ് കത്തീഡ്രൽ',
  temple: 'ശ്രീ മാരിയമ്മൻ ക്ഷേത്രം',
  mosque: 'വെള്ളിമാട് ജുമാ മസ്ജിദ്',
  stadium: 'മുനിസിപ്പൽ സ്റ്റേഡിയം',
};

/** A way in from the road: a straight strip of packed gravel from a plot's gate. */
interface Path { ax: number; az: number; bx: number; bz: number; half: number }

const ROW = 128, ROW_W = 1024;

/** One texture holding every name board, a row each. */
function boardTexture(sites: Site[]): THREE.Texture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = ROW_W;
  canvas.height = ROW * 8;
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  sites.forEach((s, i) => {
    const y = i * ROW;
    g.fillStyle = '#1d4a86';
    g.fillRect(0, y, ROW_W, ROW);
    g.strokeStyle = '#f3efe2';
    g.lineWidth = 5;
    g.strokeRect(7, y + 7, ROW_W - 14, ROW - 14);
    const line = (text: string, font: (px: number) => string, px: number, cy: number, colour: string) => {
      g.font = font(px);
      const w = g.measureText(text).width;
      if (w > ROW_W - 70) g.font = font((px * (ROW_W - 70)) / w);
      g.fillStyle = colour;
      g.fillText(text, ROW_W / 2, cy);
    };
    line(s.id === 'ksrtc' ? 'കെ.എസ്.ആർ.ടി.സി. ബസ് സ്റ്റേഷൻ' : MALAYALAM[s.kind], (px) => `700 ${px}px "${FONT}", sans-serif`, 46, y + 42, '#ffd95a');
    line(s.name.toUpperCase(), (px) => `700 ${px}px system-ui, "Segoe UI", Arial, sans-serif`, 38, y + 92, '#ffffff');
  });
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export class Landmarks {
  readonly group = new THREE.Group();
  readonly sites: Site[];
  /** One mesh per landmark, in the order of `sites`. */
  readonly models: THREE.Mesh[] = [];
  readonly paths: Path[] = [];
  /** Where people stand waiting: x, z, and the way they face. */
  readonly waiting: [number, number, number][] = [];
  private readonly walls: Solid[][] = [];
  triangles = 0;
  solids = 0;

  /** `bus` is the traffic bus model, parked in the bus stand's bays. */
  constructor(land: Land, physics?: Physics, bus?: THREE.BufferGeometry) {
    this.sites = land.sites;
    const boards: number[] = [], boardUv: number[] = [];
    this.sites.forEach((site, index) => {
      const kit = new Kit(site, land);
      if (site.kind === 'jain') jain(kit);
      else if (site.id === 'ksrtc') depot(kit, bus);
      else if (site.kind === 'busstand') busStand(kit, bus);
      else if (site.kind === 'church') church(kit);
      else if (site.kind === 'temple') temple(kit);
      else if (site.kind === 'mosque') mosque(kit);
      else stadium(kit);
      const geometry = mergeGeometries(kit.parts);
      for (const p of kit.parts) p.dispose();
      const mesh = new THREE.Mesh(geometry, landmarkMaterial());
      mesh.position.set(site.x, site.y, site.z);
      mesh.rotation.y = -site.heading;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.name = site.id;
      mesh.updateMatrixWorld();
      this.group.add(mesh);
      this.models.push(mesh);
      this.triangles += geometry.attributes.position.count / 3;
      this.solids += kit.solids.length;
      // What the chase camera must not look through: anything wide and taller than a compound wall.
      this.walls.push(kit.solids.filter((s) => Math.max(s.hx, s.hz) >= 1 && s.y + s.hy > 2.4));
      if (physics) {
        const q = { x: 0, y: Math.sin(-site.heading / 2), z: 0, w: Math.cos(-site.heading / 2) };
        for (const s of kit.solids) {
          const [x, z] = siteWorld(site, s.x, s.z);
          const desc = physics.rapier.ColliderDesc.cuboid(s.hx, s.hy, s.hz);
          desc.setTranslation(x, site.y + s.y, z);
          desc.setRotation(q);
          physics.world.createCollider(desc);
        }
      }
      if (kit.board) {
        const b = kit.board, v0 = 1 - (index * ROW) / (ROW * 8), v1 = 1 - ((index + 1) * ROW) / (ROW * 8);
        // Seen from the road the plot's +x runs to the viewer's left, so the texture is laid right to left.
        const corner = (lx: number, y: number) => { const [x, z] = siteWorld(site, lx, b.z); return [x, site.y + y, z]; };
        const tl = corner(b.x - b.w / 2, b.y + b.h / 2), tr = corner(b.x + b.w / 2, b.y + b.h / 2);
        const bl = corner(b.x - b.w / 2, b.y - b.h / 2), br = corner(b.x + b.w / 2, b.y - b.h / 2);
        boards.push(...tl, ...bl, ...br, ...tl, ...br, ...tr);
        boardUv.push(1, v0, 1, v1, 0, v1, 1, v0, 0, v1, 0, v0);
      }
      for (const [lx, lz] of kit.waiting) this.waiting.push([...siteWorld(site, lx, lz), site.heading]);
      this.pathFor(site, land);
    });
    this.buildPaths(land);
    const tex = boards.length ? boardTexture(this.sites) : null;
    if (tex) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(boards, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(boardUv, 2));
      g.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, side: THREE.DoubleSide, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.14 });
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = 'landmark-boards';
      this.group.add(mesh);
    }
  }

  /** Where a gate stands back from its road, note a path across the gap. */
  private pathFor(site: Site, land: Land) {
    if (site.kind === 'busstand') return;
    const [gx, gz] = siteWorld(site, 0, -site.d / 2 + 0.4);
    const hit = land.roads.nearest(gx, gz, 90);
    if (!hit) return;
    const len = Math.hypot(hit.x - gx, hit.z - gz), reach = len - hit.seg.halfWidth + 0.6;
    if (reach < 3) return;
    const ux = (hit.x - gx) / len, uz = (hit.z - gz) / len;
    this.paths.push({ ax: gx, az: gz, bx: gx + ux * reach, bz: gz + uz * reach, half: site.kind === 'stadium' ? 3.2 : site.kind === 'mosque' ? 1.8 : 2.4 });
  }

  private buildPaths(land: Land) {
    if (!this.paths.length) return;
    const pos: number[] = [], ACROSS = 4;
    for (const p of this.paths) {
      const len = Math.hypot(p.bx - p.ax, p.bz - p.az), n = Math.max(1, Math.ceil(len)), ux = (p.bx - p.ax) / len, uz = (p.bz - p.az) / len;
      const at = (i: number, j: number) => {
        const x = p.ax + ux * (len * i) / n - uz * p.half * ((j / ACROSS) * 2 - 1), z = p.az + uz * (len * i) / n + ux * p.half * ((j / ACROSS) * 2 - 1);
        return [x, Math.max(land.heightAt(x, z), land.meshAt(x, z)) + 0.07, z];
      };
      for (let i = 0; i < n; i++) for (let j = 0; j < ACROSS; j++) {
        const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
        pos.push(...a, ...b, ...c, ...a, ...c, ...d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const count = pos.length / 3, col = new Float32Array(count * 3), c = new THREE.Color(0xa39a88);
    for (let i = 0; i < count; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(count), 1));
    const mesh = new THREE.Mesh(g, landmarkMaterial());
    mesh.receiveShadow = true;
    mesh.name = 'landmark-paths';
    this.group.add(mesh);
  }

  private onPath(x: number, z: number, margin: number): boolean {
    for (const p of this.paths) {
      const dx = p.bx - p.ax, dz = p.bz - p.az;
      const t = Math.min(1, Math.max(0, ((x - p.ax) * dx + (z - p.az) * dz) / (dx * dx + dz * dz)));
      if (Math.hypot(x - p.ax - dx * t, z - p.az - dz * t) < p.half + margin) return true;
    }
    return false;
  }

  /** Is (x, z) on a landmark's plot or the path to its gate, or within `margin` metres of either? */
  inside(x: number, z: number, margin = 0): boolean {
    for (const s of this.sites) if (siteDistance(s, x, z) < margin) return true;
    return this.onPath(x, z, margin);
  }

  /** The landmark whose plot is within `reach` metres, if any. */
  near(x: number, z: number, reach = 30): Site | null {
    for (const s of this.sites) if (siteDistance(s, x, z) < reach) return s;
    return null;
  }

  /**
   * How far along the line from a to b (0..1) the view stays clear of landmark walls
   * at height y: the chase camera pulls in to that point.
   */
  clearAlong(ax: number, az: number, bx: number, bz: number, y: number): number {
    let best = 1;
    for (let i = 0; i < this.sites.length; i++) {
      const s = this.sites[i];
      if (siteDistance(s, ax, az) > 30 && siteDistance(s, bx, bz) > 30) continue;
      const [x0, z0] = siteLocal(s, ax, az), [x1, z1] = siteLocal(s, bx, bz);
      const dx = x1 - x0, dz = z1 - z0;
      for (const w of this.walls[i]) {
        if (s.y + w.y + w.hy < y || s.y + w.y - w.hy > y) continue;
        // Slab test against the box, in the plot's own axes.
        let t0 = 0, t1 = best;
        if (Math.abs(dx) < 1e-9) { if (Math.abs(x0 - w.x) > w.hx) continue; }
        else {
          const a = (w.x - w.hx - x0) / dx, b = (w.x + w.hx - x0) / dx;
          t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
        }
        if (Math.abs(dz) < 1e-9) { if (Math.abs(z0 - w.z) > w.hz) continue; }
        else {
          const a = (w.z - w.hz - z0) / dz, b = (w.z + w.hz - z0) / dz;
          t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
        }
        // A start inside the box (t0 = 0) is the jeep under a roof slab, not a wall in the way.
        if (t0 > 0 && t0 <= t1) best = t0;
      }
    }
    return best;
  }
}
