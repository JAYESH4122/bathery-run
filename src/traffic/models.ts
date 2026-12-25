import { atmo } from '../atmosphere/atmosphere';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Low-poly traffic, built from boxes. Local axes as the jeep: -z forward, y up,
 * origin on the ground under the middle. `aPaint` marks the panels that take the
 * per-vehicle colour.
 */
export interface VehicleKind {
  id: 'car' | 'auto' | 'bus';
  geometry: THREE.BufferGeometry;
  length: number;
  width: number;
  height: number;
  /** Cruising speed on a main road, m/s. */
  cruise: number;
  /** Smallest road rank it will turn into. */
  minRank: number;
  tints: number[];
}

const GLASS = 0x1c2a33, TYRE = 0x16171a, LAMP = 0xfff2c4, TAIL = 0xb3201c, CHROME = 0x9aa0a6;

function part(w: number, h: number, d: number, x: number, y: number, z: number, colour: number, paint = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  g.translate(x, y, z);
  const n = g.attributes.position.count;
  const c = new THREE.Color(colour), col = new Float32Array(n * 3), p = new Float32Array(n).fill(paint);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPaint', new THREE.BufferAttribute(p, 1));
  g.deleteAttribute('uv');
  return g;
}
function wheels(track: number, front: number, rear: number, r: number, w: number): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  for (const z of [front, rear]) for (const x of [-track / 2, track / 2]) out.push(part(w, r * 2, r * 2, x, r, z, TYRE));
  return out;
}

function car(): THREE.BufferGeometry {
  return mergeGeometries([
    part(1.6, 0.62, 3.7, 0, 0.58, 0, 0xffffff, 1),
    part(1.48, 0.56, 1.95, 0, 1.15, 0.2, 0xffffff, 1),
    // Glass: a band round the cabin, a touch proud of the paint.
    part(1.5, 0.36, 1.6, 0, 1.17, 0.2, GLASS),
    part(1.3, 0.38, 1.97, 0, 1.17, 0.2, GLASS),
    part(1.3, 0.1, 0.06, 0, 0.62, -1.86, LAMP),
    part(1.3, 0.1, 0.06, 0, 0.66, 1.86, TAIL),
    part(1.62, 0.14, 3.74, 0, 0.3, 0, 0x202225),
    ...wheels(1.5, -1.15, 1.15, 0.3, 0.2),
  ]);
}

function auto(): THREE.BufferGeometry {
  return mergeGeometries([
    // Passenger tub and engine cover at the back, black like most Kerala autos.
    part(1.3, 0.7, 1.45, 0, 0.6, 0.45, 0x18191b),
    part(1.3, 0.55, 0.1, 0, 1.2, 1.15, 0x18191b),
    // Nose and front panel.
    part(0.85, 0.75, 0.6, 0, 0.62, -0.75, 0x18191b),
    part(0.7, 0.5, 0.06, 0, 1.25, -0.98, GLASS),
    // Yellow hood, front band and corner posts.
    part(1.34, 0.1, 2.1, 0, 1.72, 0.1, 0xffffff, 1),
    part(0.9, 0.16, 0.08, 0, 0.98, -1.03, 0xffffff, 1),
    part(0.06, 0.75, 0.06, -0.62, 1.32, -0.9, 0xffffff, 1),
    part(0.06, 0.75, 0.06, 0.62, 1.32, -0.9, 0xffffff, 1),
    part(0.06, 0.75, 0.06, -0.62, 1.32, 1.1, 0xffffff, 1),
    part(0.06, 0.75, 0.06, 0.62, 1.32, 1.1, 0xffffff, 1),
    // Seat and a hint of driver.
    part(1.1, 0.4, 0.35, 0, 0.95, 0.75, 0x6b3b2a),
    part(0.2, 0.12, 0.05, 0, 0.72, -1.06, LAMP),
    part(1.1, 0.1, 0.05, 0, 0.5, 1.18, TAIL),
    part(0.16, 0.44, 0.44, 0, 0.22, -0.85, TYRE),
    part(0.16, 0.44, 0.44, -0.6, 0.22, 0.75, TYRE),
    part(0.16, 0.44, 0.44, 0.6, 0.22, 0.75, TYRE),
  ]);
}

function bus(): THREE.BufferGeometry {
  const L = 9.6, W = 2.4;
  return mergeGeometries([
    part(W, 1.15, L, 0, 1.1, 0, 0xffffff, 1),
    part(W, 1.2, L, 0, 2.25, 0, 0xf3efe2),
    // Window band along both sides, windscreen, back glass.
    part(W + 0.04, 0.72, L - 1.6, 0, 2.15, 0.2, GLASS),
    part(W - 0.3, 0.95, 0.06, 0, 2.05, -L / 2, GLASS),
    part(W - 0.5, 0.6, 0.06, 0, 2.2, L / 2, GLASS),
    // A contrasting stripe, roof rack, bumpers.
    part(W + 0.03, 0.16, L, 0, 1.55, 0, 0xf6c21a),
    part(W - 0.5, 0.14, L * 0.6, 0, 2.93, 0.5, CHROME),
    part(W + 0.06, 0.26, L + 0.1, 0, 0.5, 0, 0x202225),
    part(0.34, 0.18, 0.06, -0.8, 0.9, -L / 2 - 0.02, LAMP),
    part(0.34, 0.18, 0.06, 0.8, 0.9, -L / 2 - 0.02, LAMP),
    part(W - 0.4, 0.14, 0.06, 0, 0.95, L / 2 + 0.02, TAIL),
    ...wheels(W - 0.3, -L / 2 + 1.7, L / 2 - 2.3, 0.48, 0.32),
  ]);
}

export function vehicleKinds(): VehicleKind[] {
  return [
    { id: 'car', geometry: car(), length: 3.7, width: 1.6, height: 1.45, cruise: 12.5, minRank: 3, tints: [0xe9e6df, 0xb9bcc0, 0x7d1f1f, 0x2b4a7a, 0x3a3c40, 0xd8c39a, 0x7a8f6a, 0xa9482a] },
    { id: 'auto', geometry: auto(), length: 2.6, width: 1.34, height: 1.78, cruise: 9.5, minRank: 3, tints: [0xf2c21a, 0xf2c21a, 0xf5cf3a, 0xe8b410] },
    { id: 'bus', geometry: bus(), length: 9.6, width: 2.4, height: 3.0, cruise: 10.5, minRank: 6, tints: [0xb3261f, 0x1f5fa8, 0x1e7a48, 0xd9621a, 0x7a2f8a] },
  ];
}

/** Material for instanced traffic: per-vehicle paint via the `aTint` instance attribute. */
export function trafficMaterial(): THREE.MeshLambertMaterial {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uLamp = atmo.uLamp;
    // After dark, the street's lamps and shop fronts lift vehicles out of silhouette.
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLamp;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.82, 0.6) * uLamp * 0.11;');
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPaint;\nattribute vec3 aTint;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb *= mix(vec3(1.0), aTint, aPaint);');
  };
  return m;
}
