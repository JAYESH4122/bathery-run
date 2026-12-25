import { atmo, reflective } from '../atmosphere/atmosphere';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Traffic, modelled in code: rounded bodies skinned over cross-sections. Local axes as the jeep: -z forward, y up,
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

const GLASS = 0x121a20, TYRE = 0x141518, LAMP = 0xfff2c4, TAIL = 0xb3201c, CHROME = 0xb8bec4, TRIM = 0x1c1d20;
/** Surface finish, read by the material: tyres and trim are matt, paint is glossy, glass and chrome mirror the sky. */
const MATT = 0, GLOSS = 1, MIRROR = 2;

function finish(g: THREE.BufferGeometry, colour: number, paint: number, gloss: number): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  const n = out.attributes.position.count;
  const c = new THREE.Color(colour), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aPaint', new THREE.BufferAttribute(new Float32Array(n).fill(paint), 1));
  out.setAttribute('aGloss', new THREE.BufferAttribute(new Float32Array(n).fill(gloss), 1));
  out.deleteAttribute('uv');
  return out;
}

function part(w: number, h: number, d: number, x: number, y: number, z: number, colour: number, paint = 0, gloss = MATT): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return finish(g, colour, paint, gloss);
}

/** One slice across a body: where along the vehicle, floor and roof heights, half-width, corner radius. */
type Slice = [z: number, y0: number, y1: number, half: number, radius: number];

/**
 * A body skinned over a row of rounded-rectangle slices, smooth along its
 * length: bonnets slope, roofs curve and noses taper without a single box.
 */
function hull(slices: Slice[], colour: number, paint = 0, gloss = GLOSS): THREE.BufferGeometry {
  const ARC = 3, ring = 4 * (ARC + 1);
  const pos: number[] = [], idx: number[] = [];
  for (const [z, y0, y1, half, radius] of slices) {
    const r = Math.min(radius, half, (y1 - y0) / 2);
    // Four corners, each an arc, going round clockwise seen from the front.
    const corners: [number, number, number][] = [[half - r, y1 - r, 0], [half - r, y0 + r, -Math.PI / 2], [-half + r, y0 + r, Math.PI], [-half + r, y1 - r, Math.PI / 2]];
    for (const [cx, cy, a0] of corners) {
      for (let k = 0; k <= ARC; k++) {
        const a = a0 + Math.PI / 2 - (k / ARC) * (Math.PI / 2);
        pos.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r, z);
      }
    }
  }
  for (let s = 0; s + 1 < slices.length; s++) {
    for (let k = 0; k < ring; k++) {
      const a = s * ring + k, b = s * ring + ((k + 1) % ring), c = a + ring, d = b + ring;
      idx.push(a, c, b, b, c, d);
    }
  }
  // Close both ends with a fan.
  for (const s of [0, slices.length - 1]) {
    const centre = pos.length / 3, [z, y0, y1] = slices[s];
    pos.push(0, (y0 + y1) / 2, z);
    for (let k = 0; k < ring; k++) {
      const a = s * ring + k, b = s * ring + ((k + 1) % ring);
      if (s === 0) idx.push(centre, a, b);
      else idx.push(centre, b, a);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return finish(g, colour, paint, gloss);
}

/** A wheel on its side: tyre, and a hub cap that catches the light. */
function wheel(x: number, z: number, r: number, w: number): THREE.BufferGeometry[] {
  const tyre = new THREE.CylinderGeometry(r, r, w, 16);
  tyre.rotateZ(Math.PI / 2);
  tyre.translate(x, r, z);
  const hub = new THREE.CylinderGeometry(r * 0.56, r * 0.56, w + 0.03, 10);
  hub.rotateZ(Math.PI / 2);
  hub.translate(x, r, z);
  return [finish(tyre, TYRE, 0, MATT), finish(hub, 0x8a8f95, 0, GLOSS)];
}

function car(): THREE.BufferGeometry {
  return mergeGeometries([
    // Body: a low nose, a bonnet that rises to the scuttle, straight flanks, a tucked tail.
    hull([[-1.85, 0.34, 0.62, 0.6, 0.12], [-1.62, 0.26, 0.74, 0.77, 0.14], [-0.85, 0.24, 0.86, 0.8, 0.1], [0.95, 0.24, 0.88, 0.8, 0.1], [1.62, 0.28, 0.86, 0.78, 0.14], [1.85, 0.38, 0.74, 0.64, 0.12]], 0xffffff, 1),
    // Cabin: dark glass all round under a painted roof.
    hull([[-0.82, 0.84, 0.86, 0.72, 0.02], [-0.28, 0.84, 1.4, 0.64, 0.1], [0.95, 0.84, 1.42, 0.64, 0.1], [1.58, 0.84, 0.9, 0.7, 0.04]], GLASS, 0, MIRROR),
    hull([[-0.34, 1.37, 1.44, 0.62, 0.04], [0.3, 1.4, 1.47, 0.64, 0.04], [1.02, 1.38, 1.45, 0.62, 0.04]], 0xffffff, 1),
    // Pillars.
    part(0.07, 0.56, 0.08, -0.63, 1.12, 0.32, 0xffffff, 1, GLOSS),
    part(0.07, 0.56, 0.08, 0.63, 1.12, 0.32, 0xffffff, 1, GLOSS),
    // Bumpers, sills, lamps, number plates.
    hull([[-1.9, 0.26, 0.44, 0.7, 0.07], [-1.74, 0.24, 0.44, 0.8, 0.07]], TRIM, 0, MATT),
    hull([[1.74, 0.24, 0.46, 0.8, 0.07], [1.9, 0.28, 0.46, 0.7, 0.07]], TRIM, 0, MATT),
    part(0.3, 0.12, 0.08, -0.48, 0.64, -1.82, LAMP, 0, MIRROR),
    part(0.3, 0.12, 0.08, 0.48, 0.64, -1.82, LAMP, 0, MIRROR),
    part(0.24, 0.14, 0.06, -0.5, 0.7, 1.84, TAIL, 0, GLOSS),
    part(0.24, 0.14, 0.06, 0.5, 0.7, 1.84, TAIL, 0, GLOSS),
    part(0.42, 0.11, 0.03, 0, 0.42, -1.9, 0xe8e6df),
    part(0.42, 0.11, 0.03, 0, 0.46, 1.9, 0xe8e6df),
    part(0.56, 0.07, 0.04, 0, 0.6, -1.86, TRIM),
    ...[-1.15, 1.15].flatMap((z) => [-0.74, 0.74].flatMap((x) => wheel(x, z, 0.3, 0.2))),
  ]);
}

function auto(): THREE.BufferGeometry {
  const BLACK = 0x17181a;
  return mergeGeometries([
    // The tub: a narrow rounded nose swelling to the passenger bench, black like most Kerala autos.
    hull([[-1.28, 0.36, 0.92, 0.2, 0.14], [-1.05, 0.3, 1.02, 0.4, 0.16], [-0.55, 0.26, 1.0, 0.6, 0.12], [-0.1, 0.24, 0.86, 0.66, 0.1], [1.22, 0.24, 0.98, 0.66, 0.1]], BLACK, 0, GLOSS),
    // The hood: yellow, curving down to the windscreen in front and the back panel behind.
    hull([[-1.12, 1.5, 1.58, 0.46, 0.04], [-0.85, 1.66, 1.76, 0.64, 0.05], [0.9, 1.68, 1.78, 0.67, 0.05], [1.26, 1.5, 1.6, 0.66, 0.04]], 0xffffff, 1),
    // Back panel with its small window.
    part(1.3, 0.56, 0.06, 0, 1.26, 1.22, 0xffffff, 1, GLOSS),
    part(0.7, 0.22, 0.07, 0, 1.36, 1.225, GLASS, 0, MIRROR),
    // Windscreen, leaning back, with its frame.
    (() => {
      const g = new THREE.BoxGeometry(0.86, 0.6, 0.03);
      g.rotateX(0.32);
      g.translate(0, 1.27, -1.08);
      return finish(g, GLASS, 0, MIRROR);
    })(),
    part(0.05, 0.66, 0.05, -0.46, 1.27, -1.06, 0xffffff, 1, GLOSS),
    part(0.05, 0.66, 0.05, 0.46, 1.27, -1.06, 0xffffff, 1, GLOSS),
    part(0.05, 0.72, 0.05, -0.63, 1.32, 1.14, 0xffffff, 1, GLOSS),
    part(0.05, 0.72, 0.05, 0.63, 1.32, 1.14, 0xffffff, 1, GLOSS),
    part(0.05, 0.72, 0.05, -0.62, 1.32, -0.1, BLACK),
    part(0.05, 0.72, 0.05, 0.62, 1.32, -0.1, BLACK),
    // Yellow band round the nose, bench seat, headlamp, tail lamps.
    hull([[-1.3, 0.86, 0.98, 0.22, 0.05], [-1.06, 0.94, 1.06, 0.42, 0.05], [-0.56, 0.94, 1.04, 0.62, 0.05]], 0xffffff, 1),
    part(1.1, 0.42, 0.34, 0, 0.98, 0.82, 0x6b3b2a),
    part(0.2, 0.13, 0.06, 0, 0.74, -1.3, LAMP, 0, MIRROR),
    part(0.16, 0.1, 0.05, -0.5, 0.56, 1.24, TAIL, 0, GLOSS),
    part(0.16, 0.1, 0.05, 0.5, 0.56, 1.24, TAIL, 0, GLOSS),
    ...wheel(0, -0.98, 0.22, 0.13),
    ...wheel(-0.6, 0.78, 0.22, 0.14),
    ...wheel(0.6, 0.78, 0.22, 0.14),
  ]);
}

function bus(): THREE.BufferGeometry {
  const L = 9.6, W = 2.4, h = L / 2, w = W / 2;
  const windows: THREE.BufferGeometry[] = [];
  // A row of windows down each side, with pillars between.
  for (let z = -h + 1.75; z < h - 1.0; z += 1.05) {
    for (const x of [-w - 0.012, w + 0.012]) windows.push(part(0.03, 0.66, 0.9, x, 2.16, z, GLASS, 0, MIRROR));
  }
  return mergeGeometries([
    // Coloured lower body, cream upper body, both with rounded corners and a domed roof.
    hull([[-h, 0.5, 1.62, w - 0.14, 0.18], [-h + 0.3, 0.44, 1.62, w, 0.14], [h - 0.3, 0.44, 1.62, w, 0.14], [h, 0.5, 1.62, w - 0.1, 0.18]], 0xffffff, 1),
    hull([[-h + 0.04, 1.6, 2.9, w - 0.16, 0.3], [-h + 0.34, 1.6, 3.0, w, 0.3], [h - 0.3, 1.6, 3.0, w, 0.3], [h, 1.6, 2.92, w - 0.1, 0.3]], 0xf1ecdc, 0, GLOSS),
    ...windows,
    // Windscreen, back glass, the front door.
    part(W - 0.42, 0.98, 0.05, 0, 2.08, -h - 0.005, GLASS, 0, MIRROR),
    part(W - 0.6, 0.62, 0.05, 0, 2.2, h, GLASS, 0, MIRROR),
    part(0.03, 1.5, 0.8, -w - 0.012, 1.3, -h + 1.0, TRIM, 0, GLOSS),
    // Stripe, roof rack with its rails, bumpers, lamps, destination board.
    part(W + 0.03, 0.14, L - 0.5, 0, 1.56, 0, 0xf6c21a, 0, GLOSS),
    part(W - 0.5, 0.05, L * 0.62, 0, 3.08, 0.6, CHROME, 0, GLOSS),
    part(0.05, 0.14, L * 0.62, -w + 0.25, 3.02, 0.6, CHROME, 0, GLOSS),
    part(0.05, 0.14, L * 0.62, w - 0.25, 3.02, 0.6, CHROME, 0, GLOSS),
    hull([[-h - 0.08, 0.36, 0.58, w - 0.1, 0.08], [-h + 0.12, 0.34, 0.58, w + 0.02, 0.08]], TRIM, 0, MATT),
    hull([[h - 0.12, 0.34, 0.58, w + 0.02, 0.08], [h + 0.08, 0.36, 0.58, w - 0.1, 0.08]], TRIM, 0, MATT),
    part(0.36, 0.2, 0.06, -0.78, 0.92, -h - 0.02, LAMP, 0, MIRROR),
    part(0.36, 0.2, 0.06, 0.78, 0.92, -h - 0.02, LAMP, 0, MIRROR),
    part(0.3, 0.2, 0.06, -0.85, 1.0, h + 0.02, TAIL, 0, GLOSS),
    part(0.3, 0.2, 0.06, 0.85, 1.0, h + 0.02, TAIL, 0, GLOSS),
    part(1.5, 0.26, 0.05, 0, 2.74, -h + 0.02, 0x20242a),
    ...[-h + 1.7, h - 2.3].flatMap((z) => [-w + 0.2, w - 0.2].flatMap((x) => wheel(x, z, 0.48, 0.3))),
  ]);
}

export function vehicleKinds(): VehicleKind[] {
  return [
    { id: 'car', geometry: car(), length: 3.7, width: 1.6, height: 1.45, cruise: 12.5, minRank: 3, tints: [0xe9e6df, 0xb9bcc0, 0x7d1f1f, 0x2b4a7a, 0x3a3c40, 0xd8c39a, 0x7a8f6a, 0xa9482a] },
    { id: 'auto', geometry: auto(), length: 2.6, width: 1.34, height: 1.78, cruise: 9.5, minRank: 3, tints: [0xf2c21a, 0xf2c21a, 0xf5cf3a, 0xe8b410] },
    { id: 'bus', geometry: bus(), length: 9.6, width: 2.4, height: 3.0, cruise: 10.5, minRank: 6, tints: [0xb3261f, 0x1f5fa8, 0x1e7a48, 0xd9621a, 0x7a2f8a] },
  ];
}

/**
 * Material for instanced traffic: per-vehicle paint via the `aTint` instance
 * attribute, and a finish per part (`aGloss`) so paint shines, glass mirrors
 * the sky and tyres stay matt.
 */
export function trafficMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1 });
  reflective.push(m);
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uLamp = atmo.uLamp;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aPaint;\nattribute vec3 aTint;\nattribute float aGloss;\nvarying float vGloss;')
      .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb *= mix(vec3(1.0), aTint, aPaint);\nvGloss = aGloss;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLamp;\nvarying float vGloss;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = vGloss > 1.5 ? 0.07 : vGloss > 0.5 ? 0.3 : 0.92;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vGloss > 1.5 ? 0.75 : vGloss > 0.5 ? 0.22 : 0.0;')
      // After dark, the street's lamps and shop fronts lift vehicles out of silhouette.
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.82, 0.6) * uLamp * 0.11;');
  };
  return m;
}
