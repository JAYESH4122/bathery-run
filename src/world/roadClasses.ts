/**
 * Drivable OSM highway classes and how the game treats them.
 * Shared by the offline pipeline (class index) and the game (width, surface).
 * Order matters: the index is stored in roads.json. Append only.
 */
export type Surface = 'asphalt' | 'dirt';

export interface RoadClass {
  id: string;
  /** Carriageway width in metres. */
  width: number;
  surface: Surface;
  /** Painted centre line. */
  centreLine: boolean;
  /** Painted edge lines. */
  edgeLines: boolean;
  /** Higher = more important; used for spawn choice and draw order. */
  rank: number;
}

export const ROAD_CLASSES: RoadClass[] = [
  { id: 'trunk', width: 9.5, surface: 'asphalt', centreLine: true, edgeLines: true, rank: 9 },
  { id: 'primary', width: 9, surface: 'asphalt', centreLine: true, edgeLines: true, rank: 8 },
  { id: 'secondary', width: 7.5, surface: 'asphalt', centreLine: true, edgeLines: true, rank: 7 },
  { id: 'tertiary', width: 6.5, surface: 'asphalt', centreLine: true, edgeLines: false, rank: 6 },
  { id: 'unclassified', width: 5, surface: 'asphalt', centreLine: false, edgeLines: false, rank: 5 },
  { id: 'residential', width: 4.5, surface: 'asphalt', centreLine: false, edgeLines: false, rank: 4 },
  { id: 'living_street', width: 4, surface: 'asphalt', centreLine: false, edgeLines: false, rank: 3 },
  { id: 'service', width: 3.5, surface: 'asphalt', centreLine: false, edgeLines: false, rank: 2 },
  { id: 'track', width: 3, surface: 'dirt', centreLine: false, edgeLines: false, rank: 1 },
  { id: 'trunk_link', width: 6, surface: 'asphalt', centreLine: false, edgeLines: true, rank: 7 },
  { id: 'primary_link', width: 6, surface: 'asphalt', centreLine: false, edgeLines: true, rank: 7 },
  { id: 'secondary_link', width: 5.5, surface: 'asphalt', centreLine: false, edgeLines: false, rank: 6 },
  { id: 'tertiary_link', width: 5, surface: 'asphalt', centreLine: false, edgeLines: false, rank: 5 },
  { id: 'road', width: 4.5, surface: 'asphalt', centreLine: false, edgeLines: false, rank: 3 },
  { id: 'motorway', width: 11, surface: 'asphalt', centreLine: true, edgeLines: true, rank: 10 },
  { id: 'motorway_link', width: 6, surface: 'asphalt', centreLine: false, edgeLines: true, rank: 8 },
];
