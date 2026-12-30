import * as THREE from 'three';
import { atmo } from '../atmosphere/atmosphere';
import type { Land } from './land';

const CELL = 24;

/** Cheap repeatable random number from two integers and a salt. */
function rnd(a: number, b: number, salt: number) {
  const s = Math.sin(a * 127.1 + b * 311.7 + salt * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

export interface GrassOptions {
  /** Metres between tufts. */
  spacing: number;
  /** Tufts shrink to nothing between these distances from the camera. */
  near: number;
  far: number;
  /** Nothing grows where this is true (buildings, yards). */
  blocked: (x: number, z: number) => boolean;
}

/**
 * Tufts of grass around the camera, so the ground is never one flat colour.
 * Built a cell at a time as the jeep moves; each takes the colour of the
 * ground under it, sways in the wind, and shrinks away with distance so the
 * edge of the patch is never seen.
 */
export class Grass {
  readonly group = new THREE.Group();
  private readonly cells = new Map<string, THREE.Mesh>();
  private readonly material: THREE.MeshLambertMaterial;
  private readonly uniforms = { uGrassCam: { value: new THREE.Vector3() }, uGrassFade: { value: new THREE.Vector2() }, uGrassTime: { value: 0 }, uWet: atmo.uWet };
  private readonly reach: number;
  private readonly colour = new THREE.Color();
  private readonly tip = new THREE.Color();

  constructor(private readonly land: Land, private readonly opt: GrassOptions) {
    this.reach = Math.ceil((opt.far + CELL * 0.5) / CELL);
    this.uniforms.uGrassFade.value.set(opt.near, opt.far);
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aRoot;\nuniform vec3 uGrassCam; uniform vec2 uGrassFade; uniform float uGrassTime;')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
          vec3 blade = transformed - aRoot;
          float gd = distance(aRoot.xz, uGrassCam.xz);
          blade *= 1.0 - smoothstep(uGrassFade.x, uGrassFade.y, gd);
          // Wind moves the tips; a gust rolls across the field now and then.
          float gust = 0.6 + 0.4 * sin(uGrassTime * 0.6 + aRoot.x * 0.05 + aRoot.z * 0.04);
          float bend = blade.y * 0.32 * gust;
          blade.x += sin(uGrassTime * 2.1 + aRoot.x * 0.9 + aRoot.z * 0.6) * bend;
          blade.z += cos(uGrassTime * 1.7 + aRoot.x * 0.5 - aRoot.z * 0.8) * bend * 0.7;
          transformed = aRoot + blade;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uWet;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(1.0), vec3(0.72, 0.8, 0.74), uWet);');
    };
  }

  private build(cx: number, cz: number): THREE.Mesh | null {
    const { land, opt } = this, step = opt.spacing, n = Math.round(CELL / step);
    const pos: number[] = [], col: number[] = [], root: number[] = [];
    const c = this.colour, tip = this.tip;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const gi = cx * n + i, gj = cz * n + j;
        const x = (gi + rnd(gi, gj, 1)) * step, z = (gj + rnd(gi, gj, 2)) * step;
        land.heightAt(x, z);
        const edge = land.lastRoadEdge, water = land.lastWaterT;
        if (edge < 0.5 || water < 0.999) continue;
        if (land.paddyAt(x, z) > 0.2 || opt.blocked(x, z)) continue;
        land.colourAt(x, z, 0, edge, water, c);
        // Bare red earth grows little.
        const bare = c.r > c.g * 1.05;
        if (bare && rnd(gi, gj, 3) > 0.07) continue;
        const y = land.meshAt(x, z) - 0.02;
        const tall = (0.22 + 0.34 * rnd(gi, gj, 4) * rnd(gi, gj, 5)) * (bare ? 0.7 : 1);
        if (bare) c.setRGB(0.5, 0.56, 0.24);
        // Blades are darker at the root and catch the light at the tip; a few tufts have dried.
        const dry = rnd(gi, gj, 6) > 0.9 ? 0.5 : 0;
        tip.copy(c).lerp(dry ? DRY : TIP, 0.38 + dry * 0.3).multiplyScalar(1.22);
        c.multiplyScalar(0.9);
        const blades = 7, turn = rnd(gi, gj, 7) * 6.28;
        for (let k = 0; k < blades; k++) {
          const a = turn + (k / blades) * 6.28 + rnd(gi + k, gj, 8), lean = 0.06 + 0.26 * rnd(gi, gj + k, 9), h = tall * (0.65 + 0.35 * rnd(gi + k, gj + k, 10));
          const dx = Math.cos(a), dz = Math.sin(a), w = 0.05 + tall * 0.09;
          pos.push(x - dz * w, y, z + dx * w, x + dz * w, y, z - dx * w, x + dx * lean, y + h, z + dz * lean);
          col.push(c.r, c.g, c.b, c.r, c.g, c.b, tip.r, tip.g, tip.b);
          root.push(x, y, z, x, y, z, x, y, z);
        }
        // Now and then, a speck of flower.
        if (!bare && rnd(gi, gj, 11) > 0.965) {
          const f = FLOWERS[Math.floor(rnd(gi, gj, 12) * FLOWERS.length)], s = 0.045, fy = y + tall * 0.9;
          pos.push(x - s, fy, z, x + s, fy, z, x, fy + s * 1.6, z, x, fy, z - s, x, fy, z + s, x, fy + s * 1.6, z);
          for (let k = 0; k < 6; k++) {
            col.push(f.r, f.g, f.b);
            root.push(x, y, z);
          }
        }
      }
    }
    if (!pos.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setAttribute('aRoot', new THREE.Float32BufferAttribute(root, 3));
    // Lit as the ground is, so a tuft never looks like a dark cut-out.
    const up = new Float32Array(pos.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    geo.setAttribute('normal', new THREE.BufferAttribute(up, 3));
    geo.computeBoundingSphere();
    geo.boundingSphere!.radius += 1;
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** Keep the patch centred on the camera. Builds at most `budget` cells a call; returns how many are still to come. */
  update(cam: THREE.Vector3, time: number, budget = 1): number {
    this.uniforms.uGrassCam.value.copy(cam);
    this.uniforms.uGrassTime.value = time;
    const cx = Math.floor(cam.x / CELL), cz = Math.floor(cam.z / CELL), r = this.reach;
    for (const [key, mesh] of this.cells) {
      const [x, z] = key.split(',').map(Number);
      if (Math.abs(x - cx) > r + 1 || Math.abs(z - cz) > r + 1) {
        if (mesh.geometry.attributes.position) {
          this.group.remove(mesh);
          mesh.geometry.dispose();
        }
        this.cells.delete(key);
      }
    }
    let waiting = 0;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        const key = `${cx + dx},${cz + dz}`;
        if (this.cells.has(key)) continue;
        if (budget <= 0) {
          waiting++;
          continue;
        }
        budget--;
        const mesh = this.build(cx + dx, cz + dz) ?? EMPTY;
        this.cells.set(key, mesh);
        if (mesh !== EMPTY) this.group.add(mesh);
      }
    }
    return waiting;
  }
}

const TIP = new THREE.Color(0xc9d86a);
const DRY = new THREE.Color(0xd9c07a);
const FLOWERS = [0xf6e7a1, 0xffffff, 0xf2b03c, 0xd98ad0].map((h) => new THREE.Color(h));
/** Stands for a cell with nothing growing in it. */
const EMPTY = new THREE.Mesh();
