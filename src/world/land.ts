import { levelled, siteDistance, type Site } from './sites';
import * as THREE from 'three';
import { SURFACES, type GroundSample } from '../vehicle/config';
import { Heightmap, smoother, type HeightmapMeta } from './heightmap';
import { ROAD_DIP, type Carve, type RoadNetwork } from './roads';
import { Water, type WaterCarve } from './water';
import { ZONES } from './zones';

interface ZoneFile {
  x0: number; z0: number; step: number; cols: number; rows: number; zones: string[]; attribution: string;
}

function hash2(x: number, z: number) {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise in 0..1 with features about `size` metres across. */
export function valueNoise(x: number, z: number, size: number) {
  const gx = x / size, gz = z / size;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  let fx = gx - ix, fz = gz - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

/** Spacing of the fine terrain mesh, metres. Fine enough to hold a road bench. */
export const TERRAIN_CELL = 4;
const URBAN = ZONES.findIndex((z) => z.id === 'urban');
const TOWN_GREEN = new THREE.Color(0x6c8a44);

const LATERITE = new THREE.Color(0xa5673f);
const WET = new THREE.Color(0x4d4a33);
const ZONE_COLOURS = ZONES.map((z) => new THREE.Color(z.ground));

/**
 * The single source of truth for "where is the ground?". Terrain meshes, road
 * ribbons, physics colliders, trees and the camera all ask here.
 */
export class Land {
  readonly datum: number;
  /** Set once the town is loaded: true where a building stands, so nothing grows through a roof. */
  blocked?: (x: number, z: number) => boolean;
  /** Landmark plots: the ground is level on each and eases back to natural around it. */
  sites: Site[] = [];
  private readonly zoneGrid: Uint8Array;
  private readonly rc: Carve = { t: 1, y: 0, edge: 1e9 };
  private readonly wc: WaterCarve = { t: 1, y: 0, depth: 0 };

  constructor(
    readonly base: Heightmap,
    readonly roads: RoadNetwork,
    readonly water: Water,
    private readonly zoneMeta: ZoneFile,
    rle: Uint8Array,
  ) {
    this.datum = base.meta.datum;
    this.zoneGrid = new Uint8Array(zoneMeta.cols * zoneMeta.rows);
    let o = 0;
    for (let i = 0; i + 1 < rle.length; i += 2) {
      this.zoneGrid.fill(rle[i], o, o + rle[i + 1]);
      o += rle[i + 1];
    }
  }

  static async load(dir: string, roads: RoadNetwork): Promise<Land> {
    const get = async (name: string) => {
      const res = await fetch(dir + name);
      if (!res.ok) throw new Error(`Could not load ${name}: ${res.status}`);
      return res;
    };
    const [meta, bin, water, zoneMeta, zones] = await Promise.all([
      get('terrain.json').then((r) => r.json() as Promise<HeightmapMeta>),
      get('terrain.bin').then((r) => r.arrayBuffer()),
      get('water.json').then((r) => r.json()),
      get('zones.json').then((r) => r.json() as Promise<ZoneFile>),
      get('zones.bin').then((r) => r.arrayBuffer()),
    ]);
    const land = new Land(Heightmap.fromBinary(meta, bin), roads, new Water(water), zoneMeta, new Uint8Array(zones));
    const marks = await fetch(dir + 'landmarks.json');
    if (marks.ok) land.sites = ((await marks.json()) as { sites: Site[] }).sites;
    return land;
  }

  /** Natural ground before roads and water: the smoothed DEM plus a little small-scale relief. */
  natural(x: number, z: number) {
    return this.base.sample(x, z) + (valueNoise(x, z, 37) - 0.5) * 0.5 + (valueNoise(x + 91, z - 47, 13) - 0.5) * 0.16;
  }

  /** True ground height: natural ground, cut by water, benched flat under roads. */
  heightAt(x: number, z: number): number {
    let h = this.natural(x, z);
    if (this.sites.length) h = levelled(this.sites, x, z, h);
    const w = this.water.carve(x, z, this.wc);
    if (w.t < 1) h = w.y + (h - w.y) * w.t;
    const r = this.roads.carve(x, z, this.rc);
    if (r.t < 1) h = r.y + (h - r.y) * r.t;
    return h;
  }

  /**
   * Height of the terrain mesh and the physics ground: `heightAt`, lowered a little
   * near roads so grass can never poke through the asphalt ribbon. `cell` is the mesh
   * spacing; the lowered strip has to be wider than one cell.
   */
  groundAt(x: number, z: number, cell = TERRAIN_CELL): number {
    const h = this.heightAt(x, z);
    const edge = this.rc.edge;
    if (edge > cell * 2) return h;
    return h - ROAD_DIP * (1 - smoother((edge - cell * 1.1) / (cell * 0.9)));
  }

  /** Height of the drawn (and collided) terrain at any point: the same triangles the tile builder makes. */
  meshAt(x: number, z: number): number {
    const C = TERRAIN_CELL;
    const cx = Math.floor(x / C), cz = Math.floor(z / C);
    const fx = x / C - cx, fz = z / C - cz;
    const b = this.groundAt((cx + 1) * C, cz * C), d = this.groundAt(cx * C, (cz + 1) * C);
    if (fx + fz < 1) {
      const a = this.groundAt(cx * C, cz * C);
      return a + (b - a) * fx + (d - a) * fz;
    }
    const e = this.groundAt((cx + 1) * C, (cz + 1) * C);
    return e + (d - e) * (1 - fx) + (b - e) * (1 - fz);
  }

  /**
   * Height a road ribbon is drawn at. Normally the true road height; where two roads at
   * different heights squeeze the ground into a kink the mesh cannot follow, the ribbon
   * rides up over the mesh instead of letting it show through.
   */
  roadSurfaceAt(x: number, z: number): number {
    return Math.max(this.heightAt(x, z), this.meshAt(x, z) + 0.03) + 0.015;
  }

  /** Extra detail from the last `heightAt` / `groundAt` call, to avoid asking twice. */
  get lastRoadEdge() {
    return this.rc.edge;
  }
  get lastWaterT() {
    return this.wc.t;
  }
  get lastWaterDepth() {
    return this.wc.depth;
  }

  /** Tyre query: surface type and road lift under a wheel. */
  readonly ground = (x: number, z: number, out: GroundSample): void => {
    const edge = this.roads.edgeAt(x, z);
    out.lift = edge < 0.4 ? ROAD_DIP * (1 - smoother((edge + 0.25) / 0.6)) : 0;
    if (edge < 0.15) {
      out.surface = this.roads.surfaceAt(x, z);
      return;
    }
    // A bus stand's yard is concrete.
    for (const s of this.sites) {
      if (s.kind === 'busstand' && Math.abs(x - s.x) < 60 && Math.abs(z - s.z) < 60 && siteDistance(s, x, z) < 0) {
        out.surface = SURFACES.asphalt;
        return;
      }
    }
    out.surface = this.water.carve(x, z, this.wc).depth > 0.05 ? SURFACES.water : SURFACES.ground;
  };

  /** Depth of water over the ground at (x, z); 0 on roads and dry land. */
  waterDepthAt(x: number, z: number) {
    if (this.roads.carve(x, z, this.rc).t < 0.5) return 0;
    return this.water.carve(x, z, this.wc).depth;
  }

  zoneAt(x: number, z: number): number {
    const m = this.zoneMeta;
    const c = Math.round((x - m.x0) / m.step), r = Math.round((z - m.z0) / m.step);
    if (c < 0 || r < 0 || c >= m.cols || r >= m.rows) return 0;
    return this.zoneGrid[r * m.cols + c];
  }

  /** Zone with a wobbly edge, so 24 m grid squares never show. */
  zoneSoft(x: number, z: number): number {
    const jx = (valueNoise(x, z, 31) - 0.5) * 34, jz = (valueNoise(x + 500, z + 300, 31) - 0.5) * 34;
    return this.zoneAt(x + jx, z + jz);
  }

  /** How much of the ground around (x, z) is paddy field, 0..1. Matches the soft zone edges of `colourAt`. */
  paddyAt(x: number, z: number): number {
    let n = 0;
    for (let k = 0; k < 4; k++) if (ZONES[this.zoneSoft(x + (k & 1 ? 9 : -9), z + (k & 2 ? 9 : -9))].id === 'crop') n++;
    return n / 4;
  }

  /**
   * Ground colour. `slope` is rise over run; `roadEdge` and `waterT` come from the
   * height query for the same point (pass 1e9 and 1 for the far terrain).
   */
  colourAt(x: number, z: number, slope: number, roadEdge: number, waterT: number, out: THREE.Color): THREE.Color {
    // Blend four taps so zone borders are soft.
    let r = 0, g = 0, b = 0, urban = 0;
    for (let k = 0; k < 4; k++) {
      const zone = this.zoneSoft(x + (k & 1 ? 9 : -9), z + (k & 2 ? 9 : -9));
      const c = ZONE_COLOURS[zone];
      r += c.r; g += c.g; b += c.b;
      if (zone === URBAN) urban += 0.25;
    }
    out.setRGB(r / 4, g / 4, b / 4);
    // Town ground is not one colour: swept earth yards with weedy, grassy plots between.
    if (urban > 0) out.lerp(TOWN_GREEN, urban * 0.8 * smoother((valueNoise(x + 300, z - 80, 34) - 0.3) / 0.3));
    // Patchiness at two scales.
    const n = valueNoise(x, z, 55) * 0.6 + valueNoise(x + 17, z + 5, 9) * 0.4;
    out.multiplyScalar(0.82 + n * 0.36);
    // Red laterite soil shows on steep banks and along road verges.
    const bare = Math.max(smoother((slope - 0.38) / 0.3), (1 - smoother((roadEdge - 0.6) / 2.6)) * 0.85);
    if (bare > 0) out.lerp(LATERITE, bare * (0.75 + n * 0.25));
    if (waterT < 1) out.lerp(WET, (1 - waterT) * 0.7);
    return out;
  }
}
