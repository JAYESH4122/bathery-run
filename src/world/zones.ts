/**
 * Vegetation zones: what grows on a patch of land. Shared by the pipeline
 * (index stored in zones.bin) and the game. Append only.
 */
export interface Zone {
  id: string;
  /** Ground colour, linear-ish sRGB hex. */
  ground: number;
  /** Chance that a 6 m plot holds each kind of plant. */
  broadleaf: number;
  palm: number;
  shrub: number;
}

export const ZONES: Zone[] = [
  { id: 'scrub', ground: 0x6d8a45, broadleaf: 0.07, palm: 0.035, shrub: 0.12 },
  { id: 'forest', ground: 0x3f6534, broadleaf: 0.5, palm: 0.02, shrub: 0.16 },
  { id: 'crop', ground: 0x8fae4a, broadleaf: 0.004, palm: 0.012, shrub: 0.01 },
  { id: 'urban', ground: 0x9a8a68, broadleaf: 0.02, palm: 0.045, shrub: 0.03 },
  { id: 'barren', ground: 0x9c7a5a, broadleaf: 0.005, palm: 0, shrub: 0.05 },
  { id: 'plantation', ground: 0x5c7c3c, broadleaf: 0.03, palm: 0.42, shrub: 0.06 },
  { id: 'grass', ground: 0x7fa650, broadleaf: 0.02, palm: 0.01, shrub: 0.02 },
  // Satellite "tree cover" outside the reserve: homestead plantations of coffee, areca and shade trees.
  { id: 'grove', ground: 0x56793a, broadleaf: 0.16, palm: 0.1, shrub: 0.2 },
];
