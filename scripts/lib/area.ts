/** The play area and projection shared by every pipeline script. */
export const BBOX = { west: 76.235, south: 11.645, east: 76.285, north: 11.685 };
export const ORIGIN = { lat: 11.6629, lon: 76.2647 };

const R = 6371008.8;
const RAD = Math.PI / 180;
const COS0 = Math.cos(ORIGIN.lat * RAD);

/**
 * Equirectangular projection around the town centre.
 * Returns local metres with x = east and z = south (north is -z), matching
 * the game's Three.js axes.
 */
export function project(lat: number, lon: number): [number, number] {
  const x = (lon - ORIGIN.lon) * RAD * R * COS0;
  const z = -(lat - ORIGIN.lat) * RAD * R;
  return [x, z];
}

export function localBounds() {
  const [minX, maxZ] = project(BBOX.south, BBOX.west);
  const [maxX, minZ] = project(BBOX.north, BBOX.east);
  return { minX, minZ, maxX, maxZ };
}
