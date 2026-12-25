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
 * - simplifies and quantises to decimetres
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BBOX, ORIGIN, localBounds, project } from './lib/area.ts';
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
type Seg = { c: number; n: number; o: number; a: number; b: number; p: number[]; id: number };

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
  const s = simplify(clean, SIMPLIFY_TOLERANCE);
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

const b = localBounds();
const out = {
  version: 1,
  attribution: raw.source?.includes('Overture')
    ? 'Map data © OpenStreetMap contributors, via Overture Maps Foundation, ODbL 1.0'
    : 'Map data © OpenStreetMap contributors, ODbL 1.0',
  source: raw.source ?? 'OpenStreetMap via Overpass API',
  origin: ORIGIN,
  scale: SCALE,
  bounds: [b.minX, b.minZ, b.maxX, b.maxZ].map((v) => Math.round(v)),
  classes: ROAD_CLASSES.map((c) => c.id),
  names,
  junctions,
  junctionDegree,
  segs: segs.map(({ c, n, o, a, b, p }) => [c, n, o, a, b, p]),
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
console.log(`By class                 : ${[...byClass].map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`Wrote ${outPath} (${(json.length / 1024).toFixed(0)} KB)`);
