import * as THREE from 'three';
import type { Land } from './land';
import { ZONES } from './zones';

/** A plant shape in unit size: flat arrays ready to be copied into a tile's merged mesh. */
interface Template {
  pos: Float32Array;
  nor: Float32Array;
  col: Float32Array;
  /** Trunk radius at unit scale; 0 = nothing solid to hit. */
  trunk: number;
}

/** Solid trunk: x, base y, z, radius, height. */
export type Trunk = [number, number, number, number, number];

type Part = { geo: THREE.BufferGeometry; colour: (y: number, out: THREE.Color) => void; sphereNormals?: THREE.Vector3 };

function collect(parts: Part[], trunk: number): Template {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const c = new THREE.Color(), v = new THREE.Vector3();
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      if (part.sphereNormals) {
        // Round, soft shading: normals radiate from the blob's centre.
        v.set(p.getX(i), p.getY(i), p.getZ(i)).sub(part.sphereNormals).normalize();
        nor.push(v.x, v.y * 0.8 + 0.2, v.z);
      } else {
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
      }
      part.colour(p.getY(i), c);
      col.push(c.r, c.g, c.b);
    }
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), col: new Float32Array(col), trunk };
}

function blob(cx: number, cy: number, cz: number, rx: number, ry: number, top: number, bottom: number, seed: number, detail = 0): Part {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    // Lumpy, not a ball. Same lump for vertices that share a position.
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = 0.86 + 0.28 * Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7 + seed));
    p.setXYZ(i, cx + x * rx * k, cy + y * ry * k, cz + z * rx * k);
  }
  const lo = new THREE.Color(bottom), hi = new THREE.Color(top);
  return {
    geo,
    sphereNormals: new THREE.Vector3(cx, cy - ry * 0.3, cz),
    colour: (y: number, out: THREE.Color) => out.copy(lo).lerp(hi, THREE.MathUtils.clamp((y - (cy - ry)) / (2 * ry), 0, 1)),
  };
}

function trunk(height: number, r0: number, r1: number, colour: number, lean = 0): Part {
  const geo = new THREE.CylinderGeometry(r1, r0, height, 5, 2, true);
  geo.translate(0, height / 2, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / height;
    p.setX(i, p.getX(i) + lean * t * t * height);
  }
  geo.computeVertexNormals();
  const c = new THREE.Color(colour);
  return { geo, colour: (y: number, out: THREE.Color) => out.copy(c).multiplyScalar(0.75 + 0.35 * (y / height)) };
}

function frond(angle: number, length: number, droop: number, lift: number, cx: number, cy: number, colour: number): Part {
  // A bent strip: out from the crown, arching over.
  const segs = 3, w = 0.17 * length;
  const pos: number[] = [];
  const pt = (t: number, side: number) => {
    const r = t * length, y = cy + lift * length * t - droop * length * t * t;
    const width = w * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.12)) * side;
    return [cx + Math.cos(angle) * r - Math.sin(angle) * width, y, Math.sin(angle) * r + Math.cos(angle) * width];
  };
  for (let s = 0; s < segs; s++) {
    const t0 = s / segs, t1 = (s + 1) / segs;
    const a = pt(t0, -1), b = pt(t0, 1), c = pt(t1, 1), d = pt(t1, -1);
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  // Fronds are lit from both sides; point the normals mostly up so they read as bright leaf.
  const n = geo.attributes.normal;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.4, Math.abs(n.getY(i)) * 0.6 + 0.6, n.getZ(i) * 0.4);
  const c = new THREE.Color(colour);
  return { geo, colour: (y: number, out: THREE.Color) => out.copy(c).multiplyScalar(0.8 + 0.4 * THREE.MathUtils.clamp((y - cy + 0.2) * 2, 0, 1)) };
}

function palm(height: number, lean: number, fronds: number, length: number, leaf: number) {
  const parts = [trunk(height, 0.028, 0.02, 0x8a7a63, lean)];
  const cx = lean * height;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + (i % 2) * 0.3;
    parts.push(frond(a, length * (0.85 + 0.3 * ((i * 7) % 3) / 2), 0.9 + (i % 3) * 0.25, 0.75 - (i % 2) * 0.35, cx, height, leaf));
  }
  return collect(parts, 0.03);
}

/** Unit-height templates (1 = full height of the plant). */
const TEMPLATES = {
  broadleaf: [
    // Round shade tree: jackfruit, mango.
    collect([trunk(0.42, 0.035, 0.022, 0x5b4634), blob(0, 0.66, 0, 0.3, 0.3, 0x5f9a3a, 0x2c5a26, 1, 1), blob(0.14, 0.52, 0.1, 0.2, 0.18, 0x558f38, 0x2a5524, 2)], 0.035),
    // Tall and narrow: silver oak over coffee.
    collect([trunk(0.55, 0.026, 0.014, 0x6d5d4a), blob(0, 0.74, 0, 0.15, 0.27, 0x7aa55a, 0x3c6a37, 3, 1), blob(0.03, 0.5, -0.02, 0.12, 0.16, 0x6f9c52, 0x38642f, 4)], 0.026),
    // Wide rain tree.
    collect([trunk(0.4, 0.045, 0.03, 0x4f3d2e), blob(0, 0.6, 0, 0.42, 0.2, 0x4f8f34, 0x275222, 5, 1), blob(-0.2, 0.52, 0.12, 0.22, 0.14, 0x4a8832, 0x244d20, 6), blob(0.2, 0.55, -0.14, 0.24, 0.15, 0x58953a, 0x285424, 7)], 0.045),
  ],
  palm: [
    // Coconut: leaning, big crown.
    palm(1, 0.09, 8, 0.33, 0x4f8a35),
    // Areca: dead straight, slim, small crown.
    palm(1, 0, 6, 0.17, 0x3f7a33),
  ],
  shrub: [
    collect([blob(0, 0.5, 0, 0.62, 0.5, 0x5a8e3b, 0x2b5527, 8)], 0),
    // Banana-ish clump: a few big upright leaves.
    collect([0, 1, 2, 3, 4].map((i) => frond(i * 1.3, 1.0, 0.55, 1.1, 0, 0.05, 0x6aa343)), 0),
  ],
};

export type PlantKind = keyof typeof TEMPLATES;

function rand(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const treeUniforms = {
  uTreeCam: { value: new THREE.Vector3() },
  /** Trees shrink into the ground between x and y metres from the camera. */
  uTreeFade: { value: new THREE.Vector2(300, 360) },
  uTime: { value: 0 },
};

let material: THREE.MeshLambertMaterial | null = null;
export function treeMaterial() {
  if (material) return material;
  material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, treeUniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aBase;\nuniform vec3 uTreeCam; uniform vec2 uTreeFade; uniform float uTime;\nvarying vec3 vLeaf;\nvarying float vUp;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vec3 treeBase = (modelMatrix * vec4(aBase.xyz, 1.0)).xyz;
        float treeScale = 1.0 - smoothstep(uTreeFade.x, uTreeFade.y, distance(treeBase.xz, uTreeCam.xz));
        vec3 rel = transformed - aBase.xyz;
        // A little wind: tops move, bases stay put.
        float sway = rel.y * rel.y * 0.0012 * aBase.w;
        rel.x += sin(uTime * 1.3 + treeBase.x * 0.21 + treeBase.z * 0.17) * sway;
        rel.z += cos(uTime * 1.1 + treeBase.x * 0.13 - treeBase.z * 0.19) * sway;
        transformed = aBase.xyz + rel * treeScale;
        vLeaf = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vUp = rel.y;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vLeaf; varying float vUp;
        float lHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float lNoise(vec3 p) {
          vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(lHash(i), lHash(i + vec3(1, 0, 0)), f.x), mix(lHash(i + vec3(0, 1, 0)), lHash(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(lHash(i + vec3(0, 0, 1)), lHash(i + vec3(1, 0, 1)), f.x), mix(lHash(i + vec3(0, 1, 1)), lHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          float ld = length(vLeaf - cameraPosition);
          // Clumps of leaves: big soft patches, and leaf-sized speckle close up.
          float clump = lNoise(vLeaf * 0.55);
          float leaf = lNoise(vLeaf * 3.4) * smoothstep(70.0, 8.0, ld);
          // Only the green parts: trunks keep their bark.
          float green = step(diffuseColor.r * 1.05, diffuseColor.g);
          diffuseColor.rgb *= 1.0 + green * ((clump - 0.5) * 0.5 + (leaf - 0.5) * 0.4);
          // Sunlit tips run yellower, shaded hollows bluer.
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.14, 1.06, 0.72), green * smoothstep(0.5, 0.85, clump) * 0.6);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.7, 0.86, 0.95), green * smoothstep(0.5, 0.2, clump) * 0.5);
          // Canopies are darker underneath and inside.
          diffuseColor.rgb *= mix(0.6, 1.0, smoothstep(0.5, 6.5, vUp));
        }`,
      );
  };
  return material;
}

/** Plots per tile side. Each plot can hold one plant. */
const PLOTS = 21;

/**
 * All the plants of one terrain tile as a single mesh, plus the trunks that are solid.
 * Deterministic: the same tile always grows the same trees.
 */
export function growTile(land: Land, tx: number, tz: number, size: number, density: number): { geometry: THREE.BufferGeometry; trunks: Trunk[]; triangles: number } | null {
  const rnd = rand(Math.imul(tx, 73856093) ^ Math.imul(tz, 19349663) ^ 0x5bd1e995);
  const plot = size / PLOTS;
  const ox = tx * size, oz = tz * size;
  const picks: { t: Template; x: number; y: number; z: number; h: number; w: number; rot: number; tint: number; sway: number }[] = [];
  const trunks: Trunk[] = [];
  let verts = 0;
  for (let i = 0; i < PLOTS; i++) {
    for (let j = 0; j < PLOTS; j++) {
      const r1 = rnd(), r2 = rnd(), r3 = rnd(), r4 = rnd(), r5 = rnd(), r6 = rnd();
      const zone = ZONES[land.zoneSoft(ox + (i + 0.5) * plot, oz + (j + 0.5) * plot)];
      const jitter = zone.id === 'plantation' ? 0.12 : 0.9;
      const x = ox + (i + 0.5 + (r1 - 0.5) * jitter) * plot, z = oz + (j + 0.5 + (r2 - 0.5) * jitter) * plot;
      let kind: PlantKind;
      const p = r3 / density;
      if (p < zone.broadleaf) kind = 'broadleaf';
      else if (p < zone.broadleaf + zone.palm) kind = 'palm';
      else if (p < zone.broadleaf + zone.palm + zone.shrub) kind = 'shrub';
      else continue;
      if (land.blocked?.(x, z)) continue;
      const y = land.groundAt(x, z);
      // Nothing grows on the road, its verge, or in the water.
      if (land.lastRoadEdge < (kind === 'shrub' ? 1.6 : 2.6) || land.lastWaterT < 0.55) continue;
      const list = TEMPLATES[kind];
      const t = list[Math.floor(r4 * list.length) % list.length];
      const h = kind === 'broadleaf' ? 8 + r5 * 9 : kind === 'palm' ? 8 + r5 * 7 : 1.2 + r5 * 1.6;
      const w = h * (0.85 + r6 * 0.4);
      picks.push({ t, x: x - ox, y: y - 0.15, z: z - oz, h, w, rot: r6 * Math.PI * 2, tint: 0.82 + r1 * 0.36, sway: kind === 'shrub' ? 0.3 : 1 });
      verts += t.pos.length / 3;
      if (t.trunk > 0) trunks.push([x, y - 0.5, z, Math.max(0.16, t.trunk * w), Math.min(h * 0.4, 4)]);
    }
  }
  if (!picks.length) return null;
  const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), col = new Float32Array(verts * 3), base = new Float32Array(verts * 4);
  let o = 0;
  for (const k of picks) {
    const cs = Math.cos(k.rot), sn = Math.sin(k.rot);
    const { pos: tp, nor: tn, col: tc } = k.t;
    for (let v = 0; v < tp.length; v += 3, o++) {
      const lx = tp[v] * k.w, lz = tp[v + 2] * k.w;
      pos[o * 3] = k.x + lx * cs - lz * sn;
      pos[o * 3 + 1] = k.y + tp[v + 1] * k.h;
      pos[o * 3 + 2] = k.z + lx * sn + lz * cs;
      nor[o * 3] = tn[v] * cs - tn[v + 2] * sn;
      nor[o * 3 + 1] = tn[v + 1];
      nor[o * 3 + 2] = tn[v] * sn + tn[v + 2] * cs;
      col[o * 3] = tc[v] * k.tint;
      col[o * 3 + 1] = tc[v + 1] * k.tint;
      col[o * 3 + 2] = tc[v + 2] * (k.tint * 0.9);
      base[o * 4] = k.x;
      base[o * 4 + 1] = k.y;
      base[o * 4 + 2] = k.z;
      base[o * 4 + 3] = k.sway;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geometry.setAttribute('aBase', new THREE.BufferAttribute(base, 4));
  geometry.computeBoundingSphere();
  return { geometry, trunks, triangles: verts / 3 };
}
