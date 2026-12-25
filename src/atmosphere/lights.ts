import * as THREE from 'three';
import type { Land } from '../world/land';
import { atmo } from './atmosphere';

/**
 * Light after dark, done cheaply. Nothing here is a real light: a lamp is a
 * soft sprite at the bulb and an additive pool painted on the ground under it.
 * Several thousand cost about as much as one real light would.
 */

const FOG = /* glsl */ `
  uniform vec3 fogColor; uniform float fogNear; uniform float fogFar;`;

/** Soft additive discs (uv -1..1 across each quad). Colour and strength per vertex. */
function poolMaterial(strength: THREE.IUniform<number>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uStrength: strength },
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -10,
    vertexShader: /* glsl */ `
      attribute vec3 aGlow; varying vec3 vGlow; varying vec2 vUv; varying float vDepth;
      void main() {
        vUv = uv; vGlow = aGlow;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      ${FOG}
      uniform float uStrength; varying vec3 vGlow; varying vec2 vUv; varying float vDepth;
      void main() {
        float r = length(vUv);
        float a = pow(max(0.0, 1.0 - r), 1.7) * uStrength * (1.0 - smoothstep(fogNear, fogFar, vDepth));
        if (a < 0.003) discard;
        gl_FragColor = vec4(vGlow * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Soft additive sprites. `aGlow` is colour, `aSize` metres across. */
function glowMaterial(strength: THREE.IUniform<number>, bloom: THREE.IUniform<number>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uStrength: strength, uBloom: bloom, uScale: { value: 600 } },
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute vec3 aGlow; attribute float aSize; uniform float uScale; uniform float uBloom;
      varying vec3 vGlow; varying float vDepth;
      void main() {
        vGlow = aGlow;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
        // Never smaller than a couple of pixels: far lamps stay as points of light.
        gl_PointSize = max(2.0, uScale * aSize * (1.0 + uBloom * 2.5) / max(0.1, -mv.z));
      }`,
    fragmentShader: /* glsl */ `
      ${FOG}
      uniform float uStrength; uniform float uBloom; varying vec3 vGlow; varying float vDepth;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        float core = smoothstep(0.32, 0.0, r), halo = pow(max(0.0, 1.0 - r), 2.2);
        float a = (core * 1.4 + halo * (0.35 + uBloom * 0.5)) * uStrength * (1.0 - 0.85 * smoothstep(fogNear, fogFar, vDepth));
        if (a < 0.004) discard;
        gl_FragColor = vec4(vGlow * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

const bloom = { value: 0 };
const pixelScale = { value: 600 };

/** Call once a frame: mist makes every lamp bloom, and sprite size follows the viewport. */
export function setLightView(heightPx: number, fovDeg: number, haze: number) {
  pixelScale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  bloom.value = haze;
}

function share(m: THREE.ShaderMaterial) {
  m.uniforms.uScale = pixelScale;
  return m;
}

/** Sodium street lamps on some of the town's poles. Built once for the whole map. */
export function buildStreetLamps(land: Land, posts: { x: number; z: number }[]): THREE.Group {
  const SODIUM = [1.0, 0.72, 0.36], WHITE = [0.86, 0.93, 1.0];
  const R = 9.5, N = 3;
  const pos: number[] = [], uv: number[] = [], glow: number[] = [], idx: number[] = [];
  const bulbs: number[] = [], bulbGlow: number[] = [], bulbSize: number[] = [];
  for (let i = 0; i < posts.length; i++) {
    const post = posts[i];
    const road = land.roads.nearest(post.x, post.z, 14);
    if (!road) continue;
    // The bracket reaches out over the road.
    const d = Math.hypot(road.x - post.x, road.z - post.z) || 1;
    const tx = (road.x - post.x) / d, tz = (road.z - post.z) / d;
    const col = i % 7 === 3 ? WHITE : SODIUM;
    const cx = post.x + tx * Math.min(d, 3.2), cz = post.z + tz * Math.min(d, 3.2);
    const base = pos.length / 3;
    for (let a = 0; a <= N; a++) {
      for (let b = 0; b <= N; b++) {
        const u = (a / N) * 2 - 1, v = (b / N) * 2 - 1;
        const x = cx + u * R, z = cz + v * R;
        pos.push(x, land.groundAt(x, z) + 0.05, z);
        uv.push(u, v);
        glow.push(col[0], col[1], col[2]);
      }
    }
    for (let a = 0; a < N; a++) {
      for (let b = 0; b < N; b++) {
        const p = base + a * (N + 1) + b;
        idx.push(p, p + 1, p + N + 2, p, p + N + 2, p + N + 1);
      }
    }
    bulbs.push(post.x + tx * 1.1, land.heightAt(post.x, post.z) + 7.3, post.z + tz * 1.1);
    bulbGlow.push(col[0], col[1], col[2]);
    bulbSize.push(1.5);
  }
  const group = new THREE.Group();
  group.name = 'street lamps';
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  pg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  pg.setAttribute('aGlow', new THREE.Float32BufferAttribute(glow, 3));
  pg.setIndex(idx);
  const strength = { value: 0 };
  const pools = new THREE.Mesh(pg, poolMaterial(strength));
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.Float32BufferAttribute(bulbs, 3));
  bg.setAttribute('aGlow', new THREE.Float32BufferAttribute(bulbGlow, 3));
  bg.setAttribute('aSize', new THREE.Float32BufferAttribute(bulbSize, 1));
  const bulbStrength = { value: 0 };
  const points = new THREE.Points(bg, share(glowMaterial(bulbStrength, bloom)));
  for (const o of [pools, points]) {
    o.frustumCulled = false;
    o.matrixAutoUpdate = false;
    o.renderOrder = 6;
  }
  group.add(pools, points);
  group.userData.count = bulbSize.length;
  group.onBeforeRender = () => {};
  // Strength follows the shared lamp switch.
  pools.onBeforeRender = () => {
    strength.value = atmo.uLamp.value * 0.85;
    bulbStrength.value = atmo.uLamp.value;
  };
  group.userData.setVisible = () => (group.visible = atmo.uLamp.value > 0.01);
  return group;
}

export interface LitVehicle {
  x: number;
  y: number;
  z: number;
  heading: number;
  length: number;
  width: number;
}

/** Headlamps and tail lamps for traffic: sprites, plus a beam painted on the road ahead. */
export class VehicleLights {
  readonly group = new THREE.Group();
  private readonly pos: Float32Array;
  private readonly glow: Float32Array;
  private readonly size: Float32Array;
  private readonly points: THREE.Points;
  private readonly beamPos: Float32Array;
  private readonly beams: THREE.Mesh;
  private readonly strength = { value: 0 };
  private readonly beamStrength = { value: 0 };

  constructor(private readonly land: Land, private readonly max: number) {
    this.pos = new Float32Array(max * 4 * 3);
    this.glow = new Float32Array(max * 4 * 3);
    this.size = new Float32Array(max * 4);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aGlow', new THREE.BufferAttribute(this.glow, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, share(glowMaterial(this.strength, bloom)));

    this.beamPos = new Float32Array(max * 4 * 3);
    const uv = new Float32Array(max * 4 * 2), col = new Float32Array(max * 4 * 3), idx: number[] = [];
    for (let i = 0; i < max; i++) {
      // The disc's centre sits a third of the way along the quad, so the beam is brightest near the car.
      uv.set([-1, -0.5, 1, -0.5, 1, 1.5, -1, 1.5], i * 8);
      for (let k = 0; k < 4; k++) col.set([1.0, 0.93, 0.74], (i * 4 + k) * 3);
      idx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3);
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(this.beamPos, 3).setUsage(THREE.DynamicDrawUsage));
    bg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    bg.setAttribute('aGlow', new THREE.BufferAttribute(col, 3));
    bg.setIndex(idx);
    this.beams = new THREE.Mesh(bg, poolMaterial(this.beamStrength));
    for (const o of [this.points, this.beams]) {
      o.frustumCulled = false;
      o.renderOrder = 7;
    }
    this.group.add(this.beams, this.points);
  }

  /** `on` 0..1: how much the lamps are lit (dusk, night, heavy rain). */
  update(vehicles: readonly LitVehicle[], on: number) {
    this.group.visible = on > 0.02;
    if (!this.group.visible) return;
    this.strength.value = on;
    this.beamStrength.value = on * 0.55;
    const n = Math.min(vehicles.length, this.max), land = this.land;
    for (let i = 0; i < n; i++) {
      const v = vehicles[i];
      const fx = Math.sin(v.heading), fz = -Math.cos(v.heading), rx = -fz, rz = fx;
      const hl = v.length / 2, hw = v.width / 2 - 0.22;
      const lampY = v.y + 0.72;
      const put = (k: number, along: number, side: number, r: number, g: number, b: number, s: number) => {
        const o = (i * 4 + k) * 3;
        this.pos[o] = v.x + fx * along + rx * side;
        this.pos[o + 1] = lampY;
        this.pos[o + 2] = v.z + fz * along + rz * side;
        this.glow[o] = r;
        this.glow[o + 1] = g;
        this.glow[o + 2] = b;
        this.size[i * 4 + k] = s;
      };
      put(0, hl + 0.05, -hw, 1.0, 0.95, 0.8, 0.95);
      put(1, hl + 0.05, hw, 1.0, 0.95, 0.8, 0.95);
      put(2, -hl - 0.05, -hw, 1.0, 0.08, 0.05, 0.6);
      put(3, -hl - 0.05, hw, 1.0, 0.08, 0.05, 0.6);
      // Beam: a quad from the bumper to 17 m ahead, following the road's slope.
      const near = hl + 0.3, far = hl + 17, half = 3.4;
      const y0 = land.roadSurfaceAt(v.x + fx * near, v.z + fz * near) + 0.07, y1 = land.roadSurfaceAt(v.x + fx * far, v.z + fz * far) + 0.07;
      const b = i * 12;
      this.beamPos.set([
        v.x + fx * near - rx * half, y0, v.z + fz * near - rz * half,
        v.x + fx * near + rx * half, y0, v.z + fz * near + rz * half,
        v.x + fx * far + rx * half, y1, v.z + fz * far + rz * half,
        v.x + fx * far - rx * half, y1, v.z + fz * far - rz * half,
      ], b);
    }
    this.points.geometry.setDrawRange(0, n * 4);
    this.beams.geometry.setDrawRange(0, n * 6);
    for (const name of ['position', 'aGlow', 'aSize']) this.points.geometry.attributes[name].needsUpdate = true;
    this.beams.geometry.attributes.position.needsUpdate = true;
  }
}
