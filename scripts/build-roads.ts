/**
 * Turns data/raw/osm-roads.json into the compact road graph the game loads:
 * public/world/roads.json.
 *
 *   npm run world:build
 *
 * - projects to local metres
 * - keeps drivable classes only
 * - clips to the play area
 * - splits ways at shared nodes so every segment runs junction to junction
 * - simplifies, adds a point at least every 12 m, quantises to decimetres
 * - gives every point a height: terrain height, relaxed along the road graph
 *   so gradients are smooth, crossings agree and roads clear the streams
 *
 * Needs public/world/terrain.* and water.json (world:terrain, world:land).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BBOX, ORIGIN, loadHeightmap, localBounds, project } from './lib/area.ts';
import { densify } from './lib/lines.ts';
import { ROAD_CLASSES } from '../src/world/roadClasses.ts';

type OsmWay = {
  type: 'way';
  id: number;
  nodes: number[];
  geometry: { lat: number; lon: number }[];
  tags?: Record<string, string>;
};

const here = dirname(fileURLToPath(import.meta.url));
const inPath = resolve(here, process.argv[2] ?? '../data/raw/osm-roads.json');
const outPath = resolve(here, '../public/world/roads.json');

const SCALE = 0.1; // metres per stored unit
const SIMPLIFY_TOLERANCE = 0.25; // metres
const MAX_PIECE = 12; // metres between stored points
const Y_SCALE = 0.01;
/** Distance over which a bump in the terrain is spread along a road. */
const GRADE_LENGTH = 55;
/** Roads stay at least this far above any water they cross. */
const WATER_CLEARANCE = 0.6;

const raw = JSON.parse(readFileSync(inPath, 'utf8')) as { elements: OsmWay[]; source?: string };
const classIndex = new Map(ROAD_CLASSES.map((c, i) => [c.id, i]));

const inBox = (lat: number, lon: number) =>
  lat >= BBOX.south && lat <= BBOX.north && lon >= BBOX.west && lon <= BBOX.east;

// 1. Filter to drivable ways.
const ways = raw.elements.filter((w) => {
  if (w.type !== 'way' || !w.tags?.highway || !w.geometry || w.geometry.length < 2) return false;
  if (!classIndex.has(w.tags.highway)) return false;
  if (w.tags.area === 'yes') return false;
  if (w.tags.access === 'no' || w.tags.access === 'private') return false;
  return true;
});

// 2. Count how many kept ways use each node, to find junctions.
const nodeUse = new Map<number, number>();
for (const w of ways) {
  w.nodes.forEach((n, i) => {
    // Ends count double so a way ending mid-way on another still splits it.
    const isEnd = i === 0 || i === w.nodes.length - 1;
    nodeUse.set(n, (nodeUse.get(n) ?? 0) + (isEnd ? 2 : 1));
  });
}

type Pt = [number, number];
type Seg = { c: number; n: number; o: number; a: number; b: number; p: number[]; id: number; y: number[] };

const names: string[] = [];
const nameIndex = new Map<string, number>();
const junctionIndex = new Map<string, number>();
const junctions: number[] = [];
const junctionDegree: number[] = [];
const segs: Seg[] = [];

const q = (v: number) => Math.round(v / SCALE);

function junction(p: Pt): number {
  const key = `${q(p[0])},${q(p[1])}`;
  let j = junctionIndex.get(key);
  if (j === undefined) {
    j = junctions.length / 2;
    junctionIndex.set(key, j);
    junctions.push(q(p[0]), q(p[1]));
    junctionDegree.push(0);
  }
  junctionDegree[j]++;
  return j;
}

function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length <= 2) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const [ax, az] = pts[s];
    const [bx, bz] = pts[e];
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz || 1e-9;
    let worst = -1;
    let worstD = tol * tol;
    for (let i = s + 1; i < e; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - az) * dz) / len2));
      const ex = ax + dx * t - pts[i][0];
      const ez = az + dz * t - pts[i][1];
      const d = ex * ex + ez * ez;
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([s, worst], [worst, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function emit(w: OsmWay, pts: Pt[]) {
  // Drop consecutive duplicates.
  const clean: Pt[] = [];
  for (const p of pts) {
    const l = clean[clean.length - 1];
    if (!l || Math.hypot(p[0] - l[0], p[1] - l[1]) > 0.05) clean.push(p);
  }
  if (clean.length < 2) return;
  const s = densify(simplify(clean, SIMPLIFY_TOLERANCE), MAX_PIECE);
  const tags = w.tags!;
  const name = tags['name:en'] ?? tags.name ?? tags.ref ?? '';
  let n = -1;
  if (name) {
    n = nameIndex.get(name) ?? -1;
    if (n < 0) {
      n = names.length;
      names.push(name);
      nameIndex.set(name, n);
    }
  }
  const o =
    tags.oneway === 'yes' || tags.junction === 'roundabout' ? 1 : tags.oneway === '-1' ? -1 : 0;
  segs.push({
    c: classIndex.get(tags.highway)!,
    n,
    o,
    a: junction(s[0]),
    b: junction(s[s.length - 1]),
    p: s.flatMap(([x, z]) => [q(x), q(z)]),
    id: w.id,
    y: [],
  });
}

// 3. Walk each way, cutting at junction nodes and at the area boundary.
for (const w of ways) {
  let run: Pt[] = [];
  for (let i = 0; i < w.geometry.length; i++) {
    const g = w.geometry[i];
    const inside = inBox(g.lat, g.lon);
    if (!inside) {
      if (run.length >= 2) emit(w, run);
      run = [];
      continue;
    }
    run.push(project(g.lat, g.lon));
    const isJunction = (nodeUse.get(w.nodes[i]) ?? 0) > 1;
    if (isJunction && run.length >= 2 && i < w.geometry.length - 1) {
      emit(w, run);
      run = [run[run.length - 1]];
    }
  }
  if (run.length >= 2) emit(w, run);
}

// 4. Heights. Every stored point is a node; segment ends share their junction's node.
const hm = await loadHeightmap();
const water = JSON.parse(readFileSync(resolve(here, '../public/world/water.json'), 'utf8')) as {
  scale: number; kinds: { width: number }[]; lines: [number, number[], number[]][]; ponds: [number, number[]][];
};
const nodeX: number[] = [], nodeZ: number[] = [];
const junctionNode = new Map<number, number>();
const segNodes: number[][] = [];
for (const s of segs) {
  const ids: number[] = [];
  const n = s.p.length / 2;
  for (let i = 0; i < n; i++) {
    const j = i === 0 ? s.a : i === n - 1 ? s.b : -1;
    let id = j >= 0 ? junctionNode.get(j) : undefined;
    if (id === undefined) {
      id = nodeX.length;
      nodeX.push(s.p[i * 2] * SCALE);
      nodeZ.push(s.p[i * 2 + 1] * SCALE);
      if (j >= 0) junctionNode.set(j, id);
    }
    ids.push(id);
  }
  segNodes.push(ids);
}
const N = nodeX.length;
const links: [number, number][][] = Array.from({ length: N }, () => []);
const link = (i: number, j: number, k: number) => {
  links[i].push([j, k]);
  links[j].push([i, k]);
};
for (const ids of segNodes) {
  for (let i = 1; i < ids.length; i++) {
    const l = Math.max(1, Math.hypot(nodeX[ids[i]] - nodeX[ids[i - 1]], nodeZ[ids[i]] - nodeZ[ids[i - 1]]));
    link(ids[i], ids[i - 1], (GRADE_LENGTH * GRADE_LENGTH) / (l * l));
  }
}
// Roads that cross or run side by side without sharing a node still have to agree on height.
const NEAR = 7;
const hash = new Map<string, number[]>();
const cell = (v: number) => Math.floor(v / NEAR);
for (let i = 0; i < N; i++) {
  const k = `${cell(nodeX[i])},${cell(nodeZ[i])}`;
  let l = hash.get(k);
  if (!l) hash.set(k, (l = []));
  l.push(i);
}
const linked = new Set<number>();
for (const ids of segNodes) for (let i = 1; i < ids.length; i++) linked.add(Math.min(ids[i], ids[i - 1]) * N + Math.max(ids[i], ids[i - 1]));
let tied = 0;
for (let i = 0; i < N; i++) {
  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) {
      for (const j of hash.get(`${cell(nodeX[i]) + ox},${cell(nodeZ[i]) + oz}`) ?? []) {
        if (j <= i || linked.has(i * N + j)) continue;
        if (Math.hypot(nodeX[i] - nodeX[j], nodeZ[i] - nodeZ[j]) > NEAR) continue;
        link(i, j, 40);
        tied++;
      }
    }
  }
}
// What the terrain says, lifted where a road crosses water.
const want = new Float64Array(N);
let lifted = 0;
for (let i = 0; i < N; i++) {
  let h = hm.sample(nodeX[i], nodeZ[i]);
  for (const [kind, p, y] of water.lines) {
    const reach = water.kinds[kind].width / 2 + 7;
    for (let k = 0; k + 3 < p.length; k += 2) {
      const ax = p[k] * water.scale, az = p[k + 1] * water.scale;
      if (Math.abs(ax - nodeX[i]) > 30 || Math.abs(az - nodeZ[i]) > 30) continue;
      const dx = p[k + 2] * water.scale - ax, dz = p[k + 3] * water.scale - az;
      const t = Math.max(0, Math.min(1, ((nodeX[i] - ax) * dx + (nodeZ[i] - az) * dz) / (dx * dx + dz * dz || 1e-9)));
      if (Math.hypot(ax + dx * t - nodeX[i], az + dz * t - nodeZ[i]) > reach) continue;
      const surface = (y[k / 2] + (y[k / 2 + 1] - y[k / 2]) * t) * water.scale + WATER_CLEARANCE;
      if (surface > h) {
        h = surface;
        lifted++;
      }
    }
  }
  want[i] = h;
}
const height = Float64Array.from(want);
for (let it = 0; it < 500; it++) {
  for (let i = 0; i < N; i++) {
    let num = want[i], den = 1;
    for (const [j, k] of links[i]) {
      num += k * height[j];
      den += k;
    }
    height[i] = num / den;
  }
}
let maxGrade = 0, steepMetres = 0, maxCut = 0;
segs.forEach((s, si) => {
  const ids = segNodes[si];
  s.y = ids.map((id) => Math.round(height[id] / Y_SCALE));
  for (let i = 1; i < ids.length; i++) {
    const l = Math.hypot(nodeX[ids[i]] - nodeX[ids[i - 1]], nodeZ[ids[i]] - nodeZ[ids[i - 1]]);
    if (l < 3) continue;
    const g = Math.abs(height[ids[i]] - height[ids[i - 1]]) / l;
    maxGrade = Math.max(maxGrade, g);
    if (g > 0.1) steepMetres += l;
  }
});
for (let i = 0; i < N; i++) maxCut = Math.max(maxCut, Math.abs(height[i] - hm.sample(nodeX[i], nodeZ[i])));

const b = localBounds();
const out = {
  version: 2,
  attribution: raw.source?.includes('Overture')
    ? 'Map data © OpenStreetMap contributors, via Overture Maps Foundation, ODbL 1.0'
    : 'Map data © OpenStreetMap contributors, ODbL 1.0',
  source: raw.source ?? 'OpenStreetMap via Overpass API',
  origin: ORIGIN,
  scale: SCALE,
  yScale: Y_SCALE,
  bounds: [b.minX, b.minZ, b.maxX, b.maxZ].map((v) => Math.round(v)),
  classes: ROAD_CLASSES.map((c) => c.id),
  names,
  junctions,
  junctionDegree,
  segs: segs.map(({ c, n, o, a, b, p, y }) => [c, n, o, a, b, p, y]),
};

mkdirSync(dirname(outPath), { recursive: true });
const json = JSON.stringify(out);
writeFileSync(outPath, json);

let metres = 0;
for (const s of segs) {
  for (let i = 2; i < s.p.length; i += 2) {
    metres += Math.hypot(s.p[i] - s.p[i - 2], s.p[i + 1] - s.p[i - 1]) * SCALE;
  }
}
const byClass = new Map<string, number>();
for (const s of segs) {
  const id = ROAD_CLASSES[s.c].id;
  byClass.set(id, (byClass.get(id) ?? 0) + 1);
}
console.log(`OSM highway ways in file : ${raw.elements.length}`);
console.log(`Drivable ways kept       : ${ways.length}`);
console.log(`Segments (junction-split): ${segs.length}`);
console.log(`Junction / end nodes     : ${junctions.length / 2}`);
console.log(`Named roads              : ${names.length}`);
console.log(`Total length             : ${(metres / 1000).toFixed(1)} km`);
console.log(`Height nodes             : ${N} (${tied} ties between unconnected roads, ${lifted} lifted over water)`);
console.log(`Gradient                 : max ${(maxGrade * 100).toFixed(1)} %, ${(steepMetres / 1000).toFixed(1)} km steeper than 10 %`);
console.log(`Largest cut or fill      : ${maxCut.toFixed(1)} m`);
console.log(`By class                 : ${[...byClass].map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`Wrote ${outPath} (${(json.length / 1024).toFixed(0)} KB)`);
