import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { JEEP } from '../src/vehicle/config';
import { Vehicle } from '../src/vehicle/vehicle';
import { Heightmap } from '../src/world/heightmap';
import { Land } from '../src/world/land';
import { RoadNetwork } from '../src/world/roads';
import { Terrain } from '../src/world/terrain';
import { Town } from '../src/world/town';
import { Water } from '../src/world/water';

const file = (name: string) => readFileSync(new URL(`../public/world/${name}`, import.meta.url));
const json = (name: string) => JSON.parse(file(name).toString('utf8'));

/** The real, committed world, loaded straight from public/world. */
export function loadLand(): Land {
  const bin = file('terrain.bin');
  const base = Heightmap.fromBinary(json('terrain.json'), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer);
  const roads = new RoadNetwork(json('roads.json'));
  const land = new Land(base, roads, new Water(json('water.json')), json('zones.json'), new Uint8Array(file('zones.bin')));
  land.sites = json('landmarks.json').sites;
  return land;
}

export function loadTown(land: Land): Town {
  const bin = file('buildings.bin');
  return new Town(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer, json('town.json'), land);
}

export const DT = 1 / 120;

export async function makeWorld(withTown = false) {
  await RAPIER.init();
  const land = loadLand();
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  const town = withTown ? loadTown(land) : null;
  const terrain = new Terrain(land, RAPIER, world, {
    radius: 200, treeRadius: 0, treeDensity: 0,
    town: town ? { source: town, material: new THREE.MeshBasicMaterial(), wires: new THREE.LineBasicMaterial() } : undefined,
  });
  const car = new Vehicle(RAPIER, world, JEEP);
  car.setGroundQuery(land.ground);
  /** Height of the collider surface under (x, z), by ray. */
  const rayHeight = (x: number, z: number) => {
    const hit = world.castRay(new RAPIER.Ray({ x, y: 2000, z }, { x: 0, y: -1, z: 0 }), 4000, true, undefined, undefined, undefined, car.body);
    return hit ? 2000 - hit.timeOfImpact : NaN;
  };
  /** Set the jeep down on the road surface, level with the slope along `heading`. */
  const setDown = (x: number, z: number, heading: number) => {
    terrain.ensure(x, z);
    const fx = Math.sin(heading), fz = -Math.cos(heading);
    const pitch = Math.atan2(land.heightAt(x + fx, z + fz) - land.heightAt(x - fx, z - fz), 2);
    // Yaw about y, then pitch about the jeep's right axis.
    const hy = -heading / 2, hp = pitch / 2;
    const qy = { x: 0, y: Math.sin(hy), z: 0, w: Math.cos(hy) }, qp = { x: Math.sin(hp), y: 0, z: 0, w: Math.cos(hp) };
    const q = {
      x: qy.w * qp.x + qy.y * qp.z - qy.z * qp.y + qy.x * qp.w,
      y: qy.w * qp.y + qy.y * qp.w + qy.z * qp.x - qy.x * qp.z,
      z: qy.w * qp.z + qy.z * qp.w + qy.x * qp.y - qy.y * qp.x,
      w: qy.w * qp.w - qy.x * qp.x - qy.y * qp.y - qy.z * qp.z,
    };
    car.placePose(x, land.heightAt(x, z) + car.restHeight() + 0.05, z, q);
  };
  const step = (seconds: number, input: { throttle?: number; brake?: number; steer?: number; handbrake?: boolean } = {}, each?: () => void) => {
    const full = { throttle: 0, brake: 0, steer: 0, handbrake: false, ...input };
    for (let t = 0; t < seconds; t += DT) {
      const p = car.body.translation();
      terrain.update(p.x, p.z, 1000);
      car.step(full, DT);
      world.step();
      each?.();
    }
  };
  return { land, world, terrain, town, car, rayHeight, setDown, step };
}

/** The steepest stretch of road at least `minRank` important: where it is and which way is uphill. */
export function steepestRoad(land: Land, minRank = 4) {
  let best = { grade: 0, x: 0, z: 0, heading: 0, name: '' };
  for (const s of land.roads.segs) {
    if (s.cls.rank < minRank) continue;
    for (let i = 0; i + 3 < s.pts.length; i += 2) {
      // Look at a 36 m run so the whole jeep sits on the grade.
      const j = Math.min(s.pts.length - 2, i + 6);
      const dx = s.pts[j] - s.pts[i], dz = s.pts[j + 1] - s.pts[i + 1];
      const len = Math.hypot(dx, dz);
      if (len < 24) continue;
      const rise = s.ys[j / 2] - s.ys[i / 2];
      if (Math.abs(rise) / len > best.grade) {
        const up = Math.sign(rise);
        best = { grade: Math.abs(rise) / len, x: (s.pts[i] + s.pts[j]) / 2, z: (s.pts[i + 1] + s.pts[j + 1]) / 2, heading: Math.atan2(dx * up, -dz * up), name: s.name };
      }
    }
  }
  return best;
}
