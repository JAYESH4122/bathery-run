/**
 * A landmark's plot: a level rectangle of ground facing a road. Written by
 * scripts/build-landmarks.ts, read by the land (which levels the ground under
 * it) and by the landmark builder.
 */
export interface Site {
  id: string;
  /** Which model stands here. */
  kind: 'jain' | 'busstand' | 'church' | 'temple' | 'mosque' | 'stadium';
  /** Public name, shown in the game. */
  name: string;
  /** Centre, local metres. */
  x: number;
  z: number;
  /** Direction the front faces (towards its road): 0 = north, clockwise. */
  heading: number;
  /** Width along the front and depth back from it, metres. */
  w: number;
  d: number;
  /** Height the plot is levelled to. */
  y: number;
}

/** Ground eases back to its natural height over this many metres outside a plot. */
export const SITE_BLEND = 9;

/** Plot coordinates of a world point: [right of the front, back from the centre]. */
export function siteLocal(s: Site, x: number, z: number): [number, number] {
  const sin = Math.sin(s.heading), cos = Math.cos(s.heading);
  const dx = x - s.x, dz = z - s.z;
  return [dx * cos + dz * sin, -(dx * sin - dz * cos)];
}

/** World position of a plot point. */
export function siteWorld(s: Site, lx: number, lz: number): [number, number] {
  const sin = Math.sin(s.heading), cos = Math.cos(s.heading);
  return [s.x + lx * cos - lz * sin, s.z + lx * sin + lz * cos];
}

/** Metres outside the plot's edge; negative inside. */
export function siteDistance(s: Site, x: number, z: number): number {
  const [lx, lz] = siteLocal(s, x, z);
  const ox = Math.abs(lx) - s.w / 2, oz = Math.abs(lz) - s.d / 2;
  if (ox <= 0 && oz <= 0) return Math.max(ox, oz);
  return Math.hypot(Math.max(ox, 0), Math.max(oz, 0));
}

/** Natural height `h` at (x, z), pulled level on and around any plot. */
export function levelled(sites: readonly Site[], x: number, z: number, h: number): number {
  for (const s of sites) {
    const reach = Math.max(s.w, s.d) * 0.75 + SITE_BLEND;
    if (Math.abs(x - s.x) > reach || Math.abs(z - s.z) > reach) continue;
    const dist = siteDistance(s, x, z);
    if (dist >= SITE_BLEND) continue;
    if (dist <= 0) return s.y;
    const t = dist / SITE_BLEND, k = t * t * (3 - 2 * t);
    h = s.y + (h - s.y) * k;
  }
  return h;
}
