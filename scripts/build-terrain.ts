/**
 * Turns the cropped Copernicus DEM (data/raw/dem.*) into the height grid the
 * game loads: public/world/terrain.bin + terrain.json.
 *
 *   npm run world:terrain
 *
 * - resamples from lat/lon to a 30 m grid in local metres
 * - smooths it: GLO-30 is a surface model, so tree canopy and roofs show up
 *   as lumps that are not ground
 * - stores uint16 heights relative to a datum
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localBounds, unproject } from './lib/area.ts';

const here = dirname(fileURLToPath(import.meta.url));
const dem = JSON.parse(readFileSync(resolve(here, '../data/raw/dem.json'), 'utf8')) as {
  cols: number; rows: number; lon0: number; lat0: number; dlon: number; dlat: number; scale: number; attribution: string; source: string;
};
const raw = new Int16Array(readFileSync(resolve(here, '../data/raw/dem.bin')).buffer.slice(0));

const STEP = 30;
const MARGIN = 2400;
const SCALE = 0.05;
const SMOOTH_SIGMA = 1.1; // cells

function demAt(lat: number, lon: number) {
  let gx = (lon - dem.lon0) / dem.dlon, gy = (lat - dem.lat0) / dem.dlat;
  gx = Math.max(0, Math.min(dem.cols - 1.001, gx));
  gy = Math.max(0, Math.min(dem.rows - 1.001, gy));
  const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
  const o = iy * dem.cols + ix;
  return ((raw[o] * (1 - fx) + raw[o + 1] * fx) * (1 - fy) + (raw[o + dem.cols] * (1 - fx) + raw[o + dem.cols + 1] * fx) * fy) * dem.scale;
}

const b = localBounds();
// Snap the grid to multiples of 960 m so terrain tiles (128 m) and far cells (32 m) line up with nothing in particular
// but stay stable if the bbox is nudged.
const x0 = Math.floor((b.minX - MARGIN) / STEP) * STEP;
const z0 = Math.floor((b.minZ - MARGIN) / STEP) * STEP;
const cols = Math.ceil((b.maxX + MARGIN - x0) / STEP) + 1;
const rows = Math.ceil((b.maxZ + MARGIN - z0) / STEP) + 1;

let grid = new Float32Array(cols * rows);
for (let r = 0; r < rows; r++) {
  for (let c = 0; c < cols; c++) {
    const [lat, lon] = unproject(x0 + c * STEP, z0 + r * STEP);
    grid[r * cols + c] = demAt(lat, lon);
  }
}

// Separable Gaussian.
const radius = Math.ceil(SMOOTH_SIGMA * 3);
const kernel: number[] = [];
for (let i = -radius; i <= radius; i++) kernel.push(Math.exp(-(i * i) / (2 * SMOOTH_SIGMA * SMOOTH_SIGMA)));
const ksum = kernel.reduce((a, v) => a + v, 0);
function blur(src: Float32Array, dx: number, dy: number) {
  const out = new Float32Array(src.length);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) {
        const cc = Math.max(0, Math.min(cols - 1, c + k * dx));
        const rr = Math.max(0, Math.min(rows - 1, r + k * dy));
        s += src[rr * cols + cc] * kernel[k + radius];
      }
      out[r * cols + c] = s / ksum;
    }
  }
  return out;
}
grid = blur(blur(grid, 1, 0), 0, 1);

let min = Infinity, max = -Infinity;
for (const v of grid) {
  min = Math.min(min, v);
  max = Math.max(max, v);
}
const datum = Math.floor(min);
const out = new Uint16Array(grid.length);
for (let i = 0; i < grid.length; i++) out[i] = Math.round((grid[i] - datum) / SCALE);

// Slope statistics inside the play area, for the log.
let steep = 0, n = 0, maxSlope = 0;
let playMin = Infinity, playMax = -Infinity;
for (let r = 1; r < rows - 1; r++) {
  for (let c = 1; c < cols - 1; c++) {
    const x = x0 + c * STEP, z = z0 + r * STEP;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
    const i = r * cols + c;
    const s = Math.hypot(grid[i + 1] - grid[i - 1], grid[i + cols] - grid[i - cols]) / (2 * STEP);
    maxSlope = Math.max(maxSlope, s);
    if (s > 0.2) steep++;
    n++;
    playMin = Math.min(playMin, grid[i]);
    playMax = Math.max(playMax, grid[i]);
  }
}

const outDir = resolve(here, '../public/world');
mkdirSync(outDir, { recursive: true });
writeFileSync(resolve(outDir, 'terrain.bin'), Buffer.from(out.buffer));
writeFileSync(
  resolve(outDir, 'terrain.json'),
  JSON.stringify({ x0, z0, step: STEP, cols, rows, datum, scale: SCALE, source: dem.source, attribution: dem.attribution }),
);
console.log(`Grid                 : ${cols} x ${rows} at ${STEP} m (${((cols * STEP) / 1000).toFixed(1)} x ${((rows * STEP) / 1000).toFixed(1)} km)`);
console.log(`Elevation, all       : ${min.toFixed(0)} m to ${max.toFixed(0)} m (datum ${datum} m)`);
console.log(`Elevation, play area : ${playMin.toFixed(0)} m to ${playMax.toFixed(0)} m`);
console.log(`Slope, play area     : max ${(maxSlope * 100).toFixed(0)} %, ${((steep / n) * 100).toFixed(1)} % of ground steeper than 20 %`);
console.log(`Wrote terrain.bin (${(out.byteLength / 1024).toFixed(0)} KB)`);
