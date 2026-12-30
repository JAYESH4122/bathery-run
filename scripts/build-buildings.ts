/**
 * Turns data/raw/buildings.json into what the game loads:
 *
 *   public/world/buildings.bin   every footprint: seed, kind, floors, outline
 *   public/world/town.json       bus stops, counts, attribution
 *
 *   npm run world:buildings      (after world:roads)
 *
 * Footprints are simplified, slivers dropped, and anything touching a
 * carriageway is shrunk back or removed. No names are carried over.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { project } from './lib/area.ts';
import { simplify, type Pt } from './lib/lines.ts';
import { BUILDING_KINDS } from '../src/world/buildingKinds.ts';
import { RoadNetwork } from '../src/world/roads.ts';
import { Water } from '../src/world/water.ts';
import { siteDistance, type Site } from '../src/world/sites.ts';

type Raw = { id: string; kind: string; class: string; height: number | null; floors: number | null; osm: boolean; ring: number[] };
const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(resolve(here, '../data/raw/buildings.json'), 'utf8')) as { buildings: Raw[]; stops: { class: string; lon: number; lat: number }[] };
const world = (name: string) => JSON.parse(readFileSync(resolve(here, '../public/world', name), 'utf8'));
const roads = new RoadNetwork(world('roads.json'));
const water = new Water(world('water.json'));

// Landmark plots stay empty: the hand-built models stand there (world:landmarks runs first).
const landmarks = world('landmarks.json') as { sites: Site[]; clearings: [number, number, number][] };
const onLandmark = (x: number, z: number) =>
  landmarks.sites.some((s) => siteDistance(s, x, z) < 1.5) || landmarks.clearings.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r);

const MIN_AREA = 14;
/** Walls keep at least this far from the edge of a carriageway. */
const ROAD_CLEARANCE = 0.8;
const SCALE = 0.1;

const area = (p: Pt[]) => {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x0, z0] = p[i], [x1, z1] = p[(i + 1) % p.length];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
};
function fnv(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
const KIND: Record<string, number> = { residential: 1, commercial: 2, education: 3, medical: 4, religious: 5, civic: 6, entertainment: 6, transportation: 6 };
const probe = { t: 1, y: 0, edge: 1e9 };
const wprobe = { t: 1, y: 0, depth: 0 };
function clearance(p: Pt[]) {
  let min = Infinity;
  for (let i = 0; i < p.length; i++) {
    const [x0, z0] = p[i], [x1, z1] = p[(i + 1) % p.length];
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2));
    for (let k = 0; k < n; k++) min = Math.min(min, roads.carve(x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n, probe).edge);
  }
  return min;
}

const dropped = { sliver: 0, road: 0, water: 0, shelter: 0, landmark: 0 };
let shrunk = 0, verts = 0;
const out: number[] = []; // little-endian bytes
const u32 = (v: number) => out.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
const i16 = (v: number) => out.push(v & 255, (v >> 8) & 255);
let count = 0;
const kinds = new Array(BUILDING_KINDS.length).fill(0);
for (const b of raw.buildings) {
  if (b.class === 'shelter' || b.class === 'roof') {
    dropped.shelter++;
    continue;
  }
  let p: Pt[] = [];
  for (let i = 0; i < b.ring.length; i += 2) p.push(project(b.ring[i + 1] / 1e7, b.ring[i] / 1e7));
  // Simplify as a closed loop; satellite outlines are noisier than surveyed ones.
  const loop = (tol: number) => simplify([...p, p[0]], tol).slice(0, -1);
  let s = loop(b.osm ? 0.3 : 0.6);
  if (s.length > 20) s = loop(1.2);
  if (s.length < 3 || Math.abs(area(s)) < MIN_AREA) {
    dropped.sliver++;
    continue;
  }
  if (area(s) < 0) s.reverse();
  const cx = s.reduce((a, v) => a + v[0], 0) / s.length, cz = s.reduce((a, v) => a + v[1], 0) / s.length;
  if (onLandmark(cx, cz) || s.some(([x, z]) => onLandmark(x, z))) {
    dropped.landmark++;
    continue;
  }
  if (water.carve(cx, cz, wprobe).depth > 0) {
    dropped.water++;
    continue;
  }
  // Pull back from the road if the outline strays onto it.
  let f = 1;
  let ok = clearance(s) >= ROAD_CLEARANCE;
  while (!ok && f > 0.62) {
    f -= 0.06;
    const t = s.map(([x, z]): Pt => [cx + (x - cx) * f, cz + (z - cz) * f]);
    if (clearance(t) >= ROAD_CLEARANCE && Math.abs(area(t)) >= MIN_AREA) {
      s = t;
      ok = true;
      shrunk++;
    }
  }
  if (!ok) {
    dropped.road++;
    continue;
  }
  const kind = KIND[b.kind] ?? 0;
  const floors = Math.max(0, Math.min(6, b.floors ?? (b.height ? Math.round(b.height / 3.2) : 0)));
  const q = s.map(([x, z]) => [Math.round(x / SCALE), Math.round(z / SCALE)]);
  u32(fnv(b.id));
  u32(kind | (floors << 8) | (q.length << 16));
  u32(q[0][0] >>> 0);
  u32(q[0][1] >>> 0);
  for (let i = 1; i < q.length; i++) {
    i16(q[i][0] - q[i - 1][0]);
    i16(q[i][1] - q[i - 1][1]);
  }
  count++;
  verts += q.length;
  kinds[kind]++;
}

const outDir = resolve(here, '../public/world');
mkdirSync(outDir, { recursive: true });
const head = [count & 255, (count >>> 8) & 255, (count >>> 16) & 255, (count >>> 24) & 255];
writeFileSync(resolve(outDir, 'buildings.bin'), Buffer.from([...head, ...out]));
const stops = raw.stops.filter((s) => s.class === 'bus_stop').map((s) => project(s.lat / 1e7, s.lon / 1e7).map((v) => Math.round(v * 10) / 10));
writeFileSync(
  resolve(outDir, 'town.json'),
  JSON.stringify({
    scale: SCALE,
    buildings: count,
    stops,
    attribution: 'Building footprints from OpenStreetMap contributors (ODbL 1.0) and Google Open Buildings (CC BY 4.0), via Overture Maps Foundation',
  }),
);
console.log(`Footprints in file : ${raw.buildings.length}`);
console.log(`Kept               : ${count} (${shrunk} pulled back from a road), ${(verts / count).toFixed(1)} corners on average`);
console.log(`Dropped            : ${dropped.sliver} slivers, ${dropped.road} on a road, ${dropped.water} in water, ${dropped.shelter} shelters/roofs, ${dropped.landmark} on landmark plots`);
console.log(`By kind            : ${BUILDING_KINDS.map((k, i) => `${k} ${kinds[i]}`).join(', ')}`);
console.log(`Bus stops          : ${stops.length}`);
console.log(`buildings.bin      : ${((out.length + 4) / 1024).toFixed(0)} KB`);
