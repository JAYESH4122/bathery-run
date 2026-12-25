import * as THREE from 'three';
import type { RoadNetwork, RoadSeg } from './roads';

const CHUNK = 500;
/** Render order: everything on the flat ground is painted back-to-front without depth. */
export const ORDER = { ground: -20, road: -15, paint: -10, skid: -8 };

const ASPHALT = new THREE.Color(0x5a5c62);
const ASPHALT_MINOR = new THREE.Color(0x6a6966);
const DIRT = new THREE.Color(0xa06a44);
const PAINT = new THREE.Color(0xe9e4d4);

class Builder {
  pos: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  vert(x: number, y: number, z: number, c: THREE.Color) {
    this.pos.push(x, y, z);
    this.col.push(c.r, c.g, c.b);
    return this.pos.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number) {
    this.idx.push(a, b, c, a, c, d);
  }
  build(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    const n = new Float32Array(this.pos.length);
    for (let i = 1; i < n.length; i += 3) n[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Left-hand normal of direction (dx, dz) on the ground plane. */
function offsets(pts: Float32Array): Float32Array {
  // Per-point mitre offset vectors (unit-ish, scaled by 1/cos of the half angle).
  const n = pts.length / 2;
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const px = pts[Math.max(0, i - 1) * 2], pz = pts[Math.max(0, i - 1) * 2 + 1];
    const cx = pts[i * 2], cz = pts[i * 2 + 1];
    const nx = pts[Math.min(n - 1, i + 1) * 2], nz = pts[Math.min(n - 1, i + 1) * 2 + 1];
    let ax = cx - px, az = cz - pz;
    let bx = nx - cx, bz = nz - cz;
    const al = Math.hypot(ax, az), bl = Math.hypot(bx, bz);
    if (al > 1e-6) { ax /= al; az /= al; } else { ax = bx / (bl || 1); az = bz / (bl || 1); }
    if (bl > 1e-6) { bx /= bl; bz /= bl; } else { bx = ax; bz = az; }
    let tx = ax + bx, tz = az + bz;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-4) { tx = ax; tz = az; } else { tx /= tl; tz /= tl; }
    const cosHalf = Math.max(0.5, tx * ax + tz * az);
    out[i * 2] = tz / cosHalf;
    out[i * 2 + 1] = -tx / cosHalf;
  }
  return out;
}

function ribbon(b: Builder, pts: Float32Array, off: Float32Array, from: number, to: number, y: number, c: THREE.Color) {
  let pl = -1, pr = -1;
  for (let i = 0; i < pts.length / 2; i++) {
    const x = pts[i * 2], z = pts[i * 2 + 1];
    const ox = off[i * 2], oz = off[i * 2 + 1];
    const l = b.vert(x + ox * from, y, z + oz * from, c);
    const r = b.vert(x + ox * to, y, z + oz * to, c);
    if (pl >= 0) b.quad(pl, l, r, pr);
    pl = l;
    pr = r;
  }
}

function disc(b: Builder, x: number, z: number, r: number, y: number, c: THREE.Color) {
  const centre = b.vert(x, y, z, c);
  const N = 14;
  let prev = b.vert(x + r, y, z, c);
  for (let i = 1; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const cur = b.vert(x + Math.cos(a) * r, y, z - Math.sin(a) * r, c);
    b.idx.push(centre, prev, cur);
    prev = cur;
  }
}

/** Walks a polyline and calls `emit` for each [start, end] dash in metres along it. */
function dashes(pts: Float32Array, startAt: number, endBefore: number, dash: number, gap: number, emit: (x0: number, z0: number, x1: number, z1: number) => void) {
  let walked = 0;
  let total = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) total += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
  const stop = total - endBefore;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i], az = pts[i + 1];
    const dx = pts[i + 2] - ax, dz = pts[i + 3] - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    // Dashes are placed on a global phase along the road so they don't bunch at vertices.
    let s = Math.max(startAt, Math.ceil((walked - dash) / (dash + gap)) * (dash + gap));
    for (; s < walked + len && s < stop; s += dash + gap) {
      const t0 = Math.max(0, (s - walked) / len);
      const t1 = Math.min(1, (Math.min(s + dash, stop) - walked) / len);
      if (t1 > t0) emit(ax + dx * t0, az + dz * t0, ax + dx * t1, az + dz * t1);
    }
    walked += len;
  }
}

export interface RoadMeshes {
  group: THREE.Group;
  triangles: number;
}

export function buildRoadMeshes(net: RoadNetwork): RoadMeshes {
  const group = new THREE.Group();
  group.name = 'roads';
  const chunks = new Map<string, { road: Builder; paint: Builder; segs: RoadSeg[] }>();
  const chunkFor = (x: number, z: number) => {
    const k = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let c = chunks.get(k);
    if (!c) chunks.set(k, (c = { road: new Builder(), paint: new Builder(), segs: [] }));
    return c;
  };

  // Junction radius = widest road meeting there.
  const jRadius = new Float32Array(net.junctions.length / 2);
  const jRank = new Int8Array(net.junctions.length / 2);
  const jSurfaceDirt = new Uint8Array(net.junctions.length / 2).fill(1);
  for (const s of net.segs) {
    for (const j of [s.a, s.b]) {
      jRadius[j] = Math.max(jRadius[j], s.halfWidth);
      jRank[j] = Math.max(jRank[j], s.cls.rank);
      if (s.cls.surface === 'asphalt') jSurfaceDirt[j] = 0;
    }
  }

  const colourOf = (s: RoadSeg) => (s.cls.surface === 'dirt' ? DIRT : s.cls.rank >= 6 ? ASPHALT : ASPHALT_MINOR);

  // Low-ranked roads first so main roads paint over side-road ends.
  const ordered = [...net.segs].sort((p, q) => p.cls.rank - q.cls.rank);
  for (const s of ordered) {
    const mid = Math.floor(s.pts.length / 4) * 2;
    const c = chunkFor(s.pts[mid], s.pts[mid + 1]);
    const off = offsets(s.pts);
    ribbon(c.road, s.pts, off, -s.halfWidth, s.halfWidth, 0, colourOf(s));
    c.segs.push(s);

    // Painted lines stop short of real junctions.
    const trim = (j: number) => (net.junctionDegree[j] >= 3 ? jRadius[j] + 3 : 0);
    if (s.cls.centreLine) {
      dashes(s.pts, trim(s.a) + 1, trim(s.b) + 1, 3, 6, (x0, z0, x1, z1) => {
        const dx = x1 - x0, dz = z1 - z0;
        const l = Math.hypot(dx, dz) || 1;
        const nx = (-dz / l) * 0.075, nz = (dx / l) * 0.075;
        c.paint.quad(
          c.paint.vert(x0 + nx, 0, z0 + nz, PAINT),
          c.paint.vert(x1 + nx, 0, z1 + nz, PAINT),
          c.paint.vert(x1 - nx, 0, z1 - nz, PAINT),
          c.paint.vert(x0 - nx, 0, z0 - nz, PAINT),
        );
      });
    }
    if (s.cls.edgeLines) {
      for (const side of [-1, 1]) {
        const e = (s.halfWidth - 0.3) * side;
        // Edge lines: continuous ribbon, trimmed by dropping end points near junctions.
        ribbonTrimmed(c.paint, s.pts, off, e - 0.06, e + 0.06, trim(s.a), trim(s.b));
      }
    }
  }

  // Junction discs, ordered by rank too.
  const jOrder = [...jRadius.keys()].sort((p, q) => jRank[p] - jRank[q]);
  for (const j of jOrder) {
    if (net.junctionDegree[j] < 1) continue;
    const x = net.junctions[j * 2], z = net.junctions[j * 2 + 1];
    const col = jSurfaceDirt[j] ? DIRT : jRank[j] >= 6 ? ASPHALT : ASPHALT_MINOR;
    disc(chunkFor(x, z).road, x, z, jRadius[j], 0, col);
  }

  const roadMat = new THREE.MeshLambertMaterial({ vertexColors: true, depthWrite: false, depthTest: false });
  const paintMat = new THREE.MeshLambertMaterial({ vertexColors: true, depthWrite: false, depthTest: false });
  let triangles = 0;
  for (const c of chunks.values()) {
    const rg = c.road.build();
    if (rg) {
      const m = new THREE.Mesh(rg, roadMat);
      m.renderOrder = ORDER.road;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      group.add(m);
      triangles += rg.index!.count / 3;
    }
    const pg = c.paint.build();
    if (pg) {
      const m = new THREE.Mesh(pg, paintMat);
      m.renderOrder = ORDER.paint;
      m.receiveShadow = true;
      m.matrixAutoUpdate = false;
      group.add(m);
      triangles += pg.index!.count / 3;
    }
  }

  const posts = buildPosts(net, jRadius);
  group.add(posts);
  triangles += posts.count * 12;
  return { group, triangles };
}

function ribbonTrimmed(b: Builder, pts: Float32Array, off: Float32Array, from: number, to: number, trimA: number, trimB: number) {
  let total = 0;
  for (let i = 0; i + 3 < pts.length; i += 2) total += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
  if (total - trimA - trimB < 2) return;
  let walked = 0;
  let pl = -1, pr = -1;
  const n = pts.length / 2;
  const put = (x: number, z: number, ox: number, oz: number) => {
    const l = b.vert(x + ox * from, 0, z + oz * from, PAINT);
    const r = b.vert(x + ox * to, 0, z + oz * to, PAINT);
    if (pl >= 0) b.quad(pl, l, r, pr);
    pl = l;
    pr = r;
  };
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2], z = pts[i * 2 + 1];
    if (i > 0) {
      const px = pts[i * 2 - 2], pz = pts[i * 2 - 1];
      const len = Math.hypot(x - px, z - pz);
      const before = walked;
      walked += len;
      // Entering the painted stretch part-way along this piece.
      if (before < trimA && walked > trimA) {
        const t = (trimA - before) / len;
        put(px + (x - px) * t, pz + (z - pz) * t, off[i * 2], off[i * 2 + 1]);
      }
      // Leaving it part-way along this piece.
      if (before < total - trimB && walked > total - trimB) {
        const t = (total - trimB - before) / len;
        put(px + (x - px) * t, pz + (z - pz) * t, off[i * 2 - 2], off[i * 2 - 1]);
        return;
      }
    }
    if (walked >= trimA && walked <= total - trimB) put(x, z, off[i * 2], off[i * 2 + 1]);
  }
}

/** Roadside marker posts: the cheapest strong speed cue there is. */
function buildPosts(net: RoadNetwork, jRadius: Float32Array): THREE.InstancedMesh {
  const spots: number[] = [];
  for (const s of net.segs) {
    if (s.cls.rank < 4) continue;
    const spacing = s.cls.rank >= 6 ? 24 : 36;
    let side = 1;
    dashes(s.pts, jRadius[s.a] + 6, jRadius[s.b] + 6, 0.01, spacing, (x0, z0, x1, z1) => {
      const dx = x1 - x0, dz = z1 - z0;
      const l = Math.hypot(dx, dz) || 1;
      const o = (s.halfWidth + 0.9) * side;
      const px = x0 + (dz / l) * o, pz = z0 - (dx / l) * o;
      side = -side;
      // Don't plant a post on another road.
      if (net.surfaceAt(px, pz).kind === 'ground') spots.push(px, pz);
    });
  }
  const geo = new THREE.BoxGeometry(0.14, 0.9, 0.14);
  geo.translate(0, 0.45, 0);
  // White post with a dark band near the top, via vertex colours.
  const colors = new Float32Array(geo.attributes.position.count * 3);
  for (let i = 0; i < geo.attributes.position.count; i++) {
    const top = geo.attributes.position.getY(i) > 0.5;
    colors.set(top ? [0.75, 0.16, 0.12] : [0.92, 0.9, 0.84], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), spots.length / 2);
  const m = new THREE.Matrix4();
  for (let i = 0; i < spots.length / 2; i++) {
    m.makeTranslation(spots[i * 2], 0, spots[i * 2 + 1]);
    mesh.setMatrixAt(i, m);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.name = 'posts';
  return mesh;
}
