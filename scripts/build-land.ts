/**
 * Turns data/raw/land.json (water, land use, land cover) into what the game loads:
 *
 *   public/world/water.json  streams and rivers as centre lines with a water
 *                            surface height per point; ponds as outlines
 *   public/world/zones.bin   a coarse grid of vegetation zones, run-length encoded
 *   public/world/zones.json  its description
 *
 *   npm run world:land        (after world:terrain)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHeightmap, localBounds, project } from './lib/area.ts';
import { densify, relax, simplify, type Pt } from './lib/lines.ts';
import { ZONES } from '../src/world/zones.ts';

type Geometry =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] }
  | { type: 'LineString'; coordinates: number[][] }
  | { type: 'MultiLineString'; coordinates: number[][][] }
  | { type: 'Point'; coordinates: number[] }
  | { type: 'GeometryCollection'; geometries: Geometry[] };
type Feature = { layer: string; subtype: string | null; class: string | null; name: string | null; geometry: Geometry };

const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(resolve(here, '../data/raw/land.json'), 'utf8')) as { features: Feature[]; source: string };
const hm = await loadHeightmap();
const b = localBounds();
const SCALE = 0.1;
const q = (v: number) => Math.round(v / SCALE);

const toLocal = (ring: number[][]): Pt[] => ring.map(([lon, lat]) => project(lat, lon));
function polygons(g: Geometry): Pt[][][] {
  if (g.type === 'Polygon') return [g.coordinates.map(toLocal)];
  if (g.type === 'MultiPolygon') return g.coordinates.map((p) => p.map(toLocal));
  if (g.type === 'GeometryCollection') return g.geometries.flatMap(polygons);
  return [];
}
function lines(g: Geometry): Pt[][] {
  if (g.type === 'LineString') return [toLocal(g.coordinates)];
  if (g.type === 'MultiLineString') return g.coordinates.map(toLocal);
  if (g.type === 'GeometryCollection') return g.geometries.flatMap(lines);
  return [];
}

// ---------------------------------------------------------------- water
/** Water only matters where a near terrain tile can exist: the play area plus the view distance. */
const REACH = 1200;
const inReach = ([x, z]: Pt) => x > b.minX - REACH && x < b.maxX + REACH && z > b.minZ - REACH && z < b.maxZ + REACH;

/** kind index -> [name, surface width m, how far the surface sits below the smoothed ground, water depth]. */
const WATER_KINDS: Record<string, [number, number, number, number]> = {
  stream: [0, 2.6, 0.7, 0.35],
  river: [1, 8, 1.5, 0.8],
  drain: [2, 1.4, 0.6, 0.25],
};

const waterLines: [number, number[], number[]][] = [];
let waterMetres = 0;
for (const f of raw.features) {
  if (f.layer !== 'water') continue;
  const kind = WATER_KINDS[f.class ?? ''];
  if (!kind) continue;
  for (const line of lines(f.geometry)) {
    // Cut into runs that stay within reach.
    let run: Pt[] = [];
    const flush = () => {
      if (run.length >= 2) {
        const pts = densify(simplify(run, 0.6), 10);
        const y = relax(pts, pts.map(([x, z]) => hm.sample(x, z) - kind[2]), 45);
        waterLines.push([kind[0], pts.flatMap(([x, z]) => [q(x), q(z)]), y.map(q)]);
        for (let i = 1; i < pts.length; i++) waterMetres += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      }
      run = [];
    };
    for (const p of line) {
      if (inReach(p)) run.push(p);
      else flush();
    }
    flush();
  }
}

const ponds: [number, number[]][] = [];
for (const f of raw.features) {
  if (f.layer !== 'water' || !['pond', 'water', 'reservoir', 'lake'].includes(f.class ?? '')) continue;
  for (const poly of polygons(f.geometry)) {
    const ring = simplify(poly[0], 0.8);
    if (ring.length < 4 || !ring.some(inReach)) continue;
    let area = 0;
    for (let i = 0; i + 1 < ring.length; i++) area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    if (Math.abs(area) / 2 < 40) continue;
    // A pond is level: it sits just under the lowest point of its bank.
    let y = Infinity;
    for (const [x, z] of densify(ring, 6)) y = Math.min(y, hm.sample(x, z));
    ponds.push([q(y - 0.25), ring.slice(0, -1).flatMap(([x, z]) => [q(x), q(z)])]);
  }
}

const outDir = resolve(here, '../public/world');
mkdirSync(outDir, { recursive: true });
const waterJson = JSON.stringify({
  version: 1,
  attribution: 'Water from OpenStreetMap contributors, via Overture Maps Foundation, ODbL 1.0',
  scale: SCALE,
  kinds: Object.entries(WATER_KINDS).map(([id, [, width, , depth]]) => ({ id, width, depth })),
  pondDepth: 1.1,
  lines: waterLines,
  ponds,
});
writeFileSync(resolve(outDir, 'water.json'), waterJson);

// ---------------------------------------------------------------- zones
const STEP = 24;
const x0 = hm.meta.x0, z0 = hm.meta.z0;
const cols = Math.floor(((hm.meta.cols - 1) * hm.meta.step) / STEP) + 1;
const rows = Math.floor(((hm.meta.rows - 1) * hm.meta.step) / STEP) + 1;
const grid = new Uint8Array(cols * rows); // 0 = scrub

const Z = Object.fromEntries(ZONES.map((z, i) => [z.id, i])) as Record<string, number>;

/** Even-odd scanline fill of a polygon with holes into the grid. */
function fill(poly: Pt[][], value: number, only?: (current: number) => boolean) {
  let minZ = Infinity, maxZ = -Infinity;
  for (const [, z] of poly[0]) {
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const r0 = Math.max(0, Math.ceil((minZ - z0) / STEP)), r1 = Math.min(rows - 1, Math.floor((maxZ - z0) / STEP));
  for (let r = r0; r <= r1; r++) {
    const z = z0 + r * STEP + 0.01;
    const xs: number[] = [];
    for (const ring of poly) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[j];
        if (az > z !== bz > z) xs.push(ax + ((z - az) / (bz - az)) * (bx - ax));
      }
    }
    xs.sort((p, s) => p - s);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - x0) / STEP)), c1 = Math.min(cols - 1, Math.floor((xs[k + 1] - x0) / STEP));
      for (let c = c0; c <= c1; c++) {
        const i = r * cols + c;
        if (!only || only(grid[i])) grid[i] = value;
      }
    }
  }
}

const COVER: Record<string, number> = { shrub: Z.scrub, forest: Z.grove, crop: Z.crop, urban: Z.urban, barren: Z.barren, grass: Z.grass };
const LAND: Record<string, number> = { forest: Z.forest, grass: Z.grass, bare_rock: Z.barren };
const USE: Record<string, number> = {
  farmland: Z.crop, orchard: Z.plantation, meadow: Z.grass, park: Z.grass, recreation_ground: Z.grass, playground: Z.grass,
  pitch: Z.grass, stadium: Z.grass, grave_yard: Z.grass, quarry: Z.barren,
  residential: Z.urban, retail: Z.urban, commercial: Z.urban, industrial: Z.urban, works: Z.urban, hospital: Z.urban,
  school: Z.urban, college: Z.urban, religious: Z.urban, farmyard: Z.urban, greenfield: Z.urban,
};
// Coarse satellite cover first, then mapped detail on top.
const passes: [string, (f: Feature) => number | undefined, ((c: number) => boolean)?][] = [
  ['land_cover', (f) => COVER[f.subtype ?? '']],
  ['land', (f) => LAND[f.class ?? '']],
  // A reserve is forest unless something is clearly farmed or built there.
  ['land_use', (f) => (f.subtype === 'protected' ? Z.forest : undefined), (c) => c === Z.scrub || c === Z.grass || c === Z.grove],
  ['land_use', (f) => (f.class && ['farmland', 'orchard', 'meadow'].includes(f.class) ? USE[f.class] : undefined)],
  ['land_use', (f) => (f.class && !['farmland', 'orchard', 'meadow'].includes(f.class) ? USE[f.class] : undefined)],
];
for (const [layer, pick, only] of passes) {
  for (const f of raw.features) {
    if (f.layer !== layer) continue;
    const v = pick(f);
    if (v === undefined) continue;
    for (const poly of polygons(f.geometry)) fill(poly, v, only);
  }
}

// Run-length encode: [value, count] byte pairs.
const rle: number[] = [];
for (let i = 0; i < grid.length; ) {
  let n = 1;
  while (i + n < grid.length && grid[i + n] === grid[i] && n < 255) n++;
  rle.push(grid[i], n);
  i += n;
}
writeFileSync(resolve(outDir, 'zones.bin'), Buffer.from(rle));
writeFileSync(
  resolve(outDir, 'zones.json'),
  JSON.stringify({
    x0, z0, step: STEP, cols, rows, zones: ZONES.map((z) => z.id),
    attribution: 'Land use from OpenStreetMap contributors (ODbL 1.0); land cover from ESA WorldCover (CC BY 4.0); both via Overture Maps Foundation',
  }),
);
if (process.argv.includes('--debug')) writeFileSync(resolve(here, '../data/cache/zones-debug.json'), JSON.stringify({ cols, rows, grid: [...grid] }));

const share = new Array(ZONES.length).fill(0);
let inPlay = 0;
for (let r = 0; r < rows; r++) {
  for (let c = 0; c < cols; c++) {
    const x = x0 + c * STEP, z = z0 + r * STEP;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
    share[grid[r * cols + c]]++;
    inPlay++;
  }
}
console.log(`Streams and rivers : ${waterLines.length} lines, ${(waterMetres / 1000).toFixed(1)} km`);
console.log(`Ponds and lakes    : ${ponds.length}`);
console.log(`water.json         : ${(waterJson.length / 1024).toFixed(0)} KB`);
console.log(`Zone grid          : ${cols} x ${rows} at ${STEP} m, ${(rle.length / 1024).toFixed(0)} KB encoded`);
console.log(`Zones in play area : ${ZONES.map((z, i) => `${z.id} ${((share[i] / inPlay) * 100).toFixed(0)}%`).join(', ')}`);
