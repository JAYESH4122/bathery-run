import * as THREE from 'three';
import { ORDER } from '../world/roadMesh';
import type { Vehicle } from './vehicle';

const MAX_QUADS = 1600;
const MAX_PARTICLES = 220;

/** Skid marks (a ring buffer of ground quads) and tyre smoke / dust (a ring buffer of points). */
export class VehicleEffects {
  readonly group = new THREE.Group();

  private readonly skidPos = new Float32Array(MAX_QUADS * 4 * 3);
  private readonly skidAlpha = new Float32Array(MAX_QUADS * 4);
  private readonly skidGeo = new THREE.BufferGeometry();
  private skidHead = 0;
  private readonly last: ({ lx: number; lz: number; rx: number; rz: number; y: number; a: number } | null)[] = [null, null, null, null];

  private readonly pPos = new Float32Array(MAX_PARTICLES * 3);
  private readonly pVel = new Float32Array(MAX_PARTICLES * 3);
  private readonly pLife = new Float32Array(MAX_PARTICLES);
  private readonly pData = new Float32Array(MAX_PARTICLES * 2); // life 0..1, kind
  private readonly pGeo = new THREE.BufferGeometry();
  private pHead = 0;
  private spawnDebt = 0;
  /** 0..1, set from the weather: wet roads throw spray instead of smoke. */
  wet = 0;

  constructor(private readonly car: Vehicle) {
    const idx: number[] = [];
    for (let q = 0; q < MAX_QUADS; q++) idx.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3);
    this.skidGeo.setAttribute('position', new THREE.BufferAttribute(this.skidPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.skidGeo.setAttribute('alpha', new THREE.BufferAttribute(this.skidAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.skidGeo.setIndex(idx);
    const skidMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -8,
      vertexShader: /* glsl */ `
        attribute float alpha; varying float vA;
        void main() { vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() { gl_FragColor = vec4(0.06, 0.06, 0.07, vA); }`,
    });
    const skids = new THREE.Mesh(this.skidGeo, skidMat);
    skids.frustumCulled = false;
    skids.renderOrder = ORDER.skid;
    this.group.add(skids);

    this.pLife.fill(1);
    this.pData.fill(1);
    this.pGeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.pGeo.setAttribute('data', new THREE.BufferAttribute(this.pData, 2).setUsage(THREE.DynamicDrawUsage));
    const pMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { scale: { value: 600 }, uLight: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec2 data; uniform float scale; varying vec2 vData;
        void main() {
          vData = data;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = data.x >= 1.0 ? 0.0 : scale * (data.y > 1.5 ? 0.3 : 0.5 + data.x * 1.9) / -mv.z;
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vData; uniform float uLight;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.2, r) * (1.0 - vData.x) * (1.0 - vData.x) * 0.5;
          vec3 c = mix(vec3(0.93, 0.93, 0.95), vec3(0.62, 0.47, 0.33), vData.y);
          // Kind 2 is payasam: small, solid, cream-coloured drops.
          if (vData.y > 1.5) { a = smoothstep(1.0, 0.7, r) * smoothstep(1.0, 0.8, 1.0 - vData.x) * 0.95; c = vec3(0.99, 0.93, 0.74); }
          gl_FragColor = vec4(c * uLight, a);
        }`,
    });
    const points = new THREE.Points(this.pGeo, pMat);
    points.frustumCulled = false;
    this.group.add(points);
    this.pMat = pMat;
  }
  private readonly pMat: THREE.ShaderMaterial;

  /** `light` 0..1: smoke and dust are only as bright as the day. */
  setLight(light: number) {
    this.pMat.uniforms.uLight.value = light;
  }

  setViewport(heightPx: number, fovDeg: number) {
    this.pMat.uniforms.scale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  /** Payasam going over the side: a few pale blobs thrown from the back of the jeep. `amount` 0..1. */
  slop(amount: number) {
    const car = this.car;
    const p0 = car.body.translation(), v = car.body.linvel();
    const fx = Math.sin(car.heading), fz = -Math.cos(car.heading);
    const n = 2 + Math.ceil(amount * 5);
    for (let i = 0; i < n; i++) {
      const p = this.pHead;
      this.pHead = (this.pHead + 1) % MAX_PARTICLES;
      // Out through the open sides and back of the load bed, below the canopy.
      const side = (Math.random() < 0.5 ? -1 : 1) * (0.85 + Math.random() * 0.2), back = 0.7 + Math.random() * 1.2;
      this.pPos.set([p0.x - fx * back - fz * side, p0.y + 0.35, p0.z - fz * back + fx * side], p * 3);
      this.pVel.set([v.x * 0.9 - fz * side * 2.5 + (Math.random() - 0.5) * 1.5, 1.5 + Math.random() * 1.8, v.z * 0.9 + fx * side * 2.5 + (Math.random() - 0.5) * 1.5], p * 3);
      this.pLife[p] = 0;
      this.pData[p * 2 + 1] = 2;
    }
  }

  clear() {
    this.skidAlpha.fill(0);
    this.skidGeo.attributes.alpha.needsUpdate = true;
    this.last.fill(null);
  }

  update(dt: number) {
    const car = this.car;
    let skidDirty = false;

    car.wheels.forEach((w, i) => {
      const marking = w.contact && w.skid > 0.25 && w.surface.kind === 'asphalt';
      if (!marking) {
        this.last[i] = null;
      } else {
        // Mark edges run across the direction of travel.
        const v = car.body.linvel();
        const sp = Math.hypot(v.x, v.z) || 1;
        const nx = (v.z / sp) * 0.11, nz = (-v.x / sp) * 0.11;
        const cur = { lx: w.cx + nx, lz: w.cz + nz, rx: w.cx - nx, rz: w.cz - nz, y: w.cy + 0.03, a: Math.min(0.55, w.skid * 0.5) };
        const prev = this.last[i];
        if (!prev) {
          this.last[i] = cur;
        } else if (Math.hypot(cur.lx - prev.lx, cur.lz - prev.lz) > 0.35) {
          const o = this.skidHead * 12;
          this.skidPos.set([prev.lx, prev.y, prev.lz, cur.lx, cur.y, cur.lz, cur.rx, cur.y, cur.rz, prev.rx, prev.y, prev.rz], o);
          this.skidAlpha.set([prev.a, cur.a, cur.a, prev.a], this.skidHead * 4);
          this.skidHead = (this.skidHead + 1) % MAX_QUADS;
          this.last[i] = cur;
          skidDirty = true;
        }
      }
    });
    if (skidDirty) {
      this.skidGeo.attributes.position.needsUpdate = true;
      this.skidGeo.attributes.alpha.needsUpdate = true;
    }

    // Spawn smoke from sliding tyres and dust from anything moving off the asphalt.
    this.spawnDebt += dt;
    const step = 1 / 70;
    while (this.spawnDebt > step) {
      this.spawnDebt -= step;
      for (const w of car.wheels) {
        if (!w.contact) continue;
        const wading = w.surface.kind === 'water';
        const offroad = w.surface.kind !== 'asphalt' && !wading;
        const spray = !offroad && !wading ? this.wet * Math.min(1, car.speed / 16) * 0.7 : 0;
        const dust = offroad ? (Math.min(1, car.speed / 18) * 0.5 + w.skid * 0.5) * (1 - 0.8 * this.wet) : wading ? Math.min(1, car.speed / 6) : spray;
        const smoke = offroad ? 0 : Math.max(0, w.skid - 0.35) * (1 - this.wet);
        const chance = Math.max(dust, smoke) * (w.front ? 0.35 : 0.8);
        if (Math.random() > chance) continue;
        const p = this.pHead;
        this.pHead = (this.pHead + 1) % MAX_PARTICLES;
        this.pPos.set([w.cx + (Math.random() - 0.5) * 0.3, w.cy + 0.15, w.cz + (Math.random() - 0.5) * 0.3], p * 3);
        const v = car.body.linvel();
        this.pVel.set([v.x * 0.12 + (Math.random() - 0.5) * 1.2, (wading ? 2.2 : spray > 0 ? 1.3 : 0.7) + Math.random() * 0.9, v.z * 0.12 + (Math.random() - 0.5) * 1.2], p * 3);
        this.pLife[p] = 0;
        this.pData[p * 2 + 1] = offroad ? 1 : 0;
      }
    }
    for (let p = 0; p < MAX_PARTICLES; p++) {
      if (this.pLife[p] >= 1) continue;
      const drop = this.pData[p * 2 + 1] > 1.5;
      this.pLife[p] = Math.min(1, this.pLife[p] + dt / (drop ? 0.8 : 1.1));
      if (drop) this.pVel[p * 3 + 1] -= 9.8 * dt;
      this.pPos[p * 3] += this.pVel[p * 3] * dt;
      this.pPos[p * 3 + 1] += this.pVel[p * 3 + 1] * dt;
      this.pPos[p * 3 + 2] += this.pVel[p * 3 + 2] * dt;
      this.pVel[p * 3] *= 1 - 1.5 * dt;
      this.pVel[p * 3 + 2] *= 1 - 1.5 * dt;
      this.pData[p * 2] = this.pLife[p];
    }
    this.pGeo.attributes.position.needsUpdate = true;
    this.pGeo.attributes.data.needsUpdate = true;
  }
}
