/**
 * Turns data/raw/landmarks.json into public/world/landmarks.json: for each
 * public landmark, a level rectangular plot facing its nearest road.
 *
 *   npm run world:landmarks      (after world:roads, before world:buildings)
 *
 * build-buildings.ts then leaves these plots empty, and the game levels the
 * ground under them and stands the hand-built models there.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadHeightmap, project } from './lib/area.ts';
import { RoadNetwork } from '../src/world/roads.ts';
import { siteWorld, type Site } from '../src/world/sites.ts';

type Raw = { id: string; kind: Site['kind']; name: string; source: string; lon: number; lat: number; ring: number[] };
const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(resolve(here, '../data/raw/landmarks.json'), 'utf8')) as { source: string; landmarks: Raw[] };
const roads = new RoadNetwork(JSON.parse(readFileSync(resolve(here, '../public/world/roads.json'), 'utf8')));
const base = await loadHeightmap();

/**
 * Room each model needs: least and most width along the front and depth back from it,
 * how much compound to add round the mapped outline, and whether roads may run through
 * the plot (a bus stand is a yard that buses drive into).
 */
const ROOM: Record<Site['kind'], { w: [number, number]; d: [number, number]; margin: number; roadsInside?: boolean }> = {
  jain: { w: [34, 44], d: [44, 56], margin: 0 },
  busstand: { w: [36, 80], d: [40, 70], margin: 0, roadsInside: true },
  church: { w: [34, 44], d: [50, 62], margin: 8 },
  temple: { w: [40, 56], d: [48, 64], margin: 0 },
  mosque: { w: [20, 42], d: [20, 46], margin: 4 },
  stadium: { w: [50, 120], d: [50, 100], margin: 0 },
};
const clamp = (v: number, [lo, hi]: [number, number]) => Math.max(lo, Math.min(hi, v));
const probe = { t: 1, y: 0, edge: 1e9 };

/** Smallest rectangle round a ring: centre, the angle of its long side, and both extents. */
function boundingRect(p: [number, number][]) {
  let best = { area: Infinity, cx: 0, cz: 0, a: 0, len: 0, wid: 0 };
  for (let i = 0; i < p.length; i++) {
    const [x0, z0] = p[i], [x1, z1] = p[(i + 1) % p.length];
    const a = Math.atan2(z1 - z0, x1 - x0), c = Math.cos(a), s = Math.sin(a);
    let lo = Infinity, hi = -Infinity, lo2 = Infinity, hi2 = -Infinity;
    for (const [x, z] of p) {
      const u = x * c + z * s, v = -x * s + z * c;
      lo = Math.min(lo, u); hi = Math.max(hi, u); lo2 = Math.min(lo2, v); hi2 = Math.max(hi2, v);
    }
    const area = (hi - lo) * (hi2 - lo2);
    if (area < best.area) {
      const u = (lo + hi) / 2, v = (lo2 + hi2) / 2;
      best = { area, cx: u * c - v * s, cz: u * s + v * c, a, len: hi - lo, wid: hi2 - lo2 };
    }
  }
  return best;
}

/** Least distance from the plot's outline to a carriageway edge. */
function clearance(s: Site) {
  let min = Infinity;
  for (let k = 0; k < 64; k++) {
    const t = (k / 64) * 4, side = Math.floor(t), f = t - side - 0.5;
    const lx = side === 0 ? f * s.w : side === 1 ? s.w / 2 : side === 2 ? -f * s.w : -s.w / 2;
    const lz = side === 0 ? -s.d / 2 : side === 1 ? f * s.d : side === 2 ? s.d / 2 : -f * s.d;
    const [x, z] = siteWorld(s, lx, lz);
    min = Math.min(min, roads.carve(x, z, probe).edge);
  }
  return min;
}

const sites: Site[] = [];
/** Circles to keep free of generic buildings: where a landmark is mapped but its plot was moved. */
const clearings: [number, number, number][] = [];
for (const r of raw.landmarks) {
  let [cx, cz] = project(r.lat / 1e7, r.lon / 1e7);
  let across = 0, along = 0, angle: number | null = null;
  if (r.ring.length >= 6) {
    const p: [number, number][] = [];
    for (let i = 0; i < r.ring.length; i += 2) p.push(project(r.ring[i + 1] / 1e7, r.ring[i] / 1e7));
    const b = boundingRect(p);
    cx = b.cx; cz = b.cz; angle = b.a; along = b.len; across = b.wid;
  }
  const road = roads.nearest(cx, cz, 400, 2) ?? roads.nearest(cx, cz, 400);
  if (!road) throw new Error(`${r.name}: no road within 400 m`);
  // Face the road. With an outline, pick whichever of its four sides looks most squarely at it.
  let heading = Math.atan2(road.x - cx, -(road.z - cz));
  let w = 0, d = 0;
  if (angle !== null) {
    let bestDot = -Infinity;
    for (let k = 0; k < 4; k++) {
      const a = angle + (k * Math.PI) / 2;
      // A side whose outward normal is (cos a, sin a) faces heading atan2(cos a, -sin a).
      const dot = (Math.cos(a) * (road.x - cx) + Math.sin(a) * (road.z - cz)) / (road.dist || 1);
      if (dot > bestDot) {
        bestDot = dot;
        heading = Math.atan2(Math.cos(a), -Math.sin(a));
        // Sides 0 and 2 are normal to the long axis: the front is then the short side.
        w = k % 2 === 0 ? across : along;
        d = k % 2 === 0 ? along : across;
      }
    }
  }
  const room = ROOM[r.kind];
  const [px, pz] = [cx, cz];
  const site: Site = { id: r.id, kind: r.kind, name: r.name, x: cx, z: cz, heading, w: clamp(w + room.margin, room.w), d: clamp(d + room.margin, room.d), y: 0 };
  const fx = Math.sin(heading), fz = -Math.cos(heading);
  let moved = 0;
  if (angle === null) {
    // Only a point is known, and not a precise one: bring the plot up to its road, leaving a forecourt.
    while (clearance(site) > 14 && moved > -60) {
      site.x += fx; site.z += fz; moved--;
    }
  }
  if (!room.roadsInside) {
    // Keep the whole plot off the carriageway: give ground first, then back away from the road.
    while (clearance(site) < 2 && (site.w > room.w[0] || site.d > room.d[0])) {
      site.w = Math.max(room.w[0], site.w - 1);
      site.d = Math.max(room.d[0], site.d - 1);
    }
    while (clearance(site) < 2 && moved < 12) {
      site.x -= fx; site.z -= fz; moved++;
    }
  }
  if (angle === null) clearings.push([Math.round(px), Math.round(pz), 22]);
  const clear = clearance(site);
  // Level at the middle height of the ground, but never far from the road it opens onto.
  const hs: number[] = [];
  for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) {
    const [x, z] = siteWorld(site, (i / 8 - 0.5) * site.w, (j / 8 - 0.5) * site.d);
    hs.push(base.sample(x, z));
  }
  hs.sort((a, b) => a - b);
  const [gx, gz] = siteWorld(site, 0, -site.d / 2);
  const gate = roads.nearest(gx, gz, 200)!;
  const roadY = roads.carve(gate.x, gate.z, probe).y;
  const median = hs[hs.length >> 1];
  site.y = Math.max(roadY - 0.4, Math.min(roadY + 1.2, median));
  const round = (v: number, n: number) => Math.round(v * n) / n;
  sites.push({ ...site, x: round(site.x, 10), z: round(site.z, 10), heading: round(site.heading, 1000), w: round(site.w, 10), d: round(site.d, 10), y: round(site.y, 100) });
  console.log(
    `${r.name.padEnd(24)} ${site.w.toFixed(0)} x ${site.d.toFixed(0)} m at (${site.x.toFixed(0)}, ${site.z.toFixed(0)})  ` +
      `gate ${gate.dist.toFixed(0)} m from ${gate.seg.name || gate.seg.cls.id}  clear ${clear.toFixed(1)} m  moved ${moved} m  ` +
      `ground ${hs[0].toFixed(1)}..${hs[hs.length - 1].toFixed(1)}, level ${site.y.toFixed(1)}, road ${roadY.toFixed(1)}`,
  );
}

writeFileSync(
  resolve(here, '../public/world/landmarks.json'),
  JSON.stringify({
    sites,
    clearings,
    attribution: 'Landmark outlines from OpenStreetMap contributors (ODbL 1.0); Jain temple position from Overture Maps places (Meta, CDLA Permissive 2.0)',
  }),
);
console.log(`landmarks.json: ${sites.length} plots`);
