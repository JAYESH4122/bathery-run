/**
 * Downloads raw OpenStreetMap road data for the play area via Overpass and
 * caches it in data/raw/. Run once (or when you want fresher map data):
 *
 *   npm run world:fetch
 *
 * Data © OpenStreetMap contributors, ODbL 1.0.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BBOX } from './lib/area.ts';

const ENDPOINTS = [
  process.env.OVERPASS_URL,
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
].filter((u): u is string => !!u);

const bbox = `${BBOX.south},${BBOX.west},${BBOX.north},${BBOX.east}`;
const query = `[out:json][timeout:90][bbox:${bbox}];
way["highway"];
out body geom;`;

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../data/raw/osm-roads.json');

async function main() {
  let lastErr: unknown;
  for (const url of ENDPOINTS) {
    try {
      console.log(`Overpass: ${url}`);
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'bathery-run-map-pipeline/0.1',
        },
        body: 'data=' + encodeURIComponent(query),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      const json = (await res.json()) as { elements: unknown[] };
      if (!Array.isArray(json.elements) || json.elements.length === 0) {
        throw new Error('Overpass returned no elements');
      }
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, JSON.stringify(json));
      console.log(`Saved ${json.elements.length} highway ways -> ${out}`);
      return;
    } catch (e) {
      lastErr = e;
      console.warn(`  failed: ${(e as Error).message}`);
    }
  }
  throw lastErr;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
