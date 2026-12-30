import { atmo } from '../atmosphere/atmosphere';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Land } from '../world/land';
import type { RoadGraph } from '../world/routing';

export interface PedestrianOptions {
  /** People walking around the player. */
  count: number;
  /** True where a building stands (with a margin), so nobody walks through a wall. */
  blocked: (x: number, z: number) => boolean;
  /** True where people are about: town streets. */
  busy: (x: number, z: number) => boolean;
}

interface Walker {
  seg: number;
  forward: boolean;
  d: number;
  /** +1: left of a -> b, -1: right. */
  side: number;
  /** Metres beyond the carriageway edge. */
  out: number;
  dodge: number;
  speed: number;
  x: number; z: number; heading: number;
  look: number;
  phase: number;
}
interface Standing { x: number; z: number; heading: number; look: number }

const SPAWN_MIN = 28, SPAWN_MAX = 130, RETIRE = 170;
const SKIN = [0x8d5a3b, 0xa66b45, 0x7a4a2f, 0xb97a55];
// Shirt or blouse, then mundu, trousers or sari.
const TOPS = [0xf4f1e8, 0x9fc3d6, 0xc8553a, 0x3f6fa0, 0xe8c24a, 0x6f9a5a, 0xd98a9e, 0x7b5aa0, 0xe9e2cf, 0x2f4f4f];
const LOWERS = [0xf7f3ea, 0xf7f3ea, 0x2d3440, 0x5a4a3a, 0xb3261f, 0x1f5fa8, 0x12733b, 0xd9621a, 0x6a2c6f];

const [SKIN_COLOURS, TOP_COLOURS, LOW_COLOURS] = [SKIN, TOPS, LOWERS].map((list) => list.map((h) => new THREE.Color(h)));

function part(g0: THREE.BufferGeometry, x: number, y: number, z: number, colour: number, limb: number, tint: number, pivot = 0, flat = 1): THREE.BufferGeometry {
  const g = g0.index ? g0.toNonIndexed() : g0;
  g.scale(1, 1, flat);
  g.translate(x, y, z);
  const n = g.attributes.position.count, c = new THREE.Color(colour);
  const col = new Float32Array(n * 3), info = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col.set([c.r, c.g, c.b], i * 3);
    info.set([limb, tint, pivot], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aPart', new THREE.BufferAttribute(info, 3));
  g.deleteAttribute('uv');
  return g;
}

/** A rounded limb or body: radius, and length between the round ends. */
const limb = (r: number, len: number) => new THREE.CapsuleGeometry(r, len, 3, 8);

/** A soft, rounded person, 1.65 m tall, facing -z. aPart = (swing direction, tint slot, pivot height). */
function figure(): THREE.BufferGeometry {
  return mergeGeometries([
    // Legs (or the two folds of a mundu), with feet.
    part(limb(0.085, 0.62), -0.09, 0.42, 0, 0xffffff, 1, 2, 0.82),
    part(limb(0.085, 0.62), 0.09, 0.42, 0, 0xffffff, -1, 2, 0.82),
    part(new THREE.SphereGeometry(0.07, 8, 5), -0.09, 0.045, -0.05, 0x2a2420, 1, 0, 0.82, 1.7),
    part(new THREE.SphereGeometry(0.07, 8, 5), 0.09, 0.045, -0.05, 0x2a2420, -1, 0, 0.82, 1.7),
    // Body, a little deeper at the chest than a tube.
    part(limb(0.175, 0.28), 0, 1.08, 0, 0xffffff, 0, 1, 0, 0.72),
    // Sleeves, then bare forearms.
    part(limb(0.058, 0.2), -0.235, 1.2, 0, 0xffffff, -0.7, 1, 1.36),
    part(limb(0.058, 0.2), 0.235, 1.2, 0, 0xffffff, 0.7, 1, 1.36),
    part(limb(0.045, 0.24), -0.245, 0.92, 0, 0xffffff, -0.7, 3, 1.36),
    part(limb(0.045, 0.24), 0.245, 0.92, 0, 0xffffff, 0.7, 3, 1.36),
    // Neck, head, hair.
    part(new THREE.CylinderGeometry(0.05, 0.055, 0.08, 8), 0, 1.4, 0, 0xffffff, 0, 3),
    part(new THREE.SphereGeometry(0.115, 12, 9), 0, 1.53, 0, 0xffffff, 0, 3, 0, 1.05),
    part(new THREE.SphereGeometry(0.122, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5), 0, 1.545, 0.018, 0x16130f, 0, 0),
  ]);
}

/**
 * People on the verges of the town's streets. They are scenery with manners:
 * not physical, and they step back from a jeep that comes too close, so nobody
 * can be hit. A few stand waiting at bus shelters and outside shops.
 */
export class Pedestrians {
  readonly mesh: THREE.InstancedMesh;
  readonly walkers: Walker[] = [];
  private readonly standing: Standing[] = [];
  private readonly anim: THREE.InstancedBufferAttribute;
  private readonly top: THREE.InstancedBufferAttribute;
  private readonly low: THREE.InstancedBufferAttribute;
  private readonly skin: THREE.InstancedBufferAttribute;
  private readonly uTime = { value: 0 };
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly cum = new Map<number, Float32Array>();
  private seed = 77123;
  private spawnTimer = 0;
  private readonly capacity: number;

  constructor(private readonly land: Land, private readonly graph: RoadGraph, readonly opts: PedestrianOptions, standingRoom = 96) {
    this.capacity = opts.count + standingRoom;
    const geo = figure();
    const attr = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * size), size);
    geo.setAttribute('aAnim', (this.anim = attr(2)));
    geo.setAttribute('aTop', (this.top = attr(3)));
    geo.setAttribute('aLow', (this.low = attr(3)));
    geo.setAttribute('aSkin', (this.skin = attr(3)));
    const material = new THREE.MeshLambertMaterial({ vertexColors: true });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uLamp = atmo.uLamp;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uLamp;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.82, 0.6) * uLamp * 0.11;');
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aPart;\nattribute vec2 aAnim;\nattribute vec3 aTop;\nattribute vec3 aLow;\nattribute vec3 aSkin;\nuniform float uTime;')
        .replace('#include <color_vertex>', '#include <color_vertex>\nvColor.rgb *= aPart.y < 0.5 ? vec3(1.0) : aPart.y < 1.5 ? aTop : aPart.y < 2.5 ? aLow : aSkin;')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
          // Legs and arms swing about hip and shoulder; aAnim = (phase, stride: 0 standing .. 1 walking).
          float swing = sin(uTime * 7.0 * max(aAnim.y, 0.35) + aAnim.x) * 0.55 * aAnim.y * aPart.x;
          float cs = cos(swing), sn = sin(swing);
          vec2 rel = vec2(transformed.y - aPart.z, transformed.z);
          if (aPart.x != 0.0) { transformed.y = aPart.z + rel.x * cs - rel.y * sn; transformed.z = rel.x * sn + rel.y * cs; }`,
        );
    };
    this.mesh = new THREE.InstancedMesh(geo, material, this.capacity);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'pedestrians';
  }

  private rnd() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  /** Someone who stays put: a shopkeeper at a door, people waiting for a bus. */
  addStanding(x: number, z: number, heading: number) {
    if (this.standing.length < this.capacity - this.opts.count) this.standing.push({ x, z, heading, look: Math.floor(this.rnd() * 1e6) });
  }

  private cumOf(index: number): Float32Array {
    let c = this.cum.get(index);
    if (!c) {
      const p = this.land.roads.segs[index].pts;
      c = new Float32Array(p.length / 2);
      for (let i = 1; i < c.length; i++) c[i] = c[i - 1] + Math.hypot(p[i * 2] - p[i * 2 - 2], p[i * 2 + 1] - p[i * 2 - 1]);
      this.cum.set(index, c);
    }
    return c;
  }

  /** Where walker `w` stands for its current progress; false if a wall is in the way there. */
  private place(w: Walker, out: { x: number; z: number; heading: number }) {
    const seg = this.land.roads.segs[w.seg], c = this.cumOf(w.seg), p = seg.pts;
    const total = c[c.length - 1], s = Math.max(0, Math.min(total, w.forward ? w.d : total - w.d));
    let i = 0;
    while (i < c.length - 2 && c[i + 1] < s) i++;
    const len = c[i + 1] - c[i] || 1, t = (s - c[i]) / len;
    const dx = (p[i * 2 + 2] - p[i * 2]) / len, dz = (p[i * 2 + 3] - p[i * 2 + 1]) / len;
    // Left of a -> b is (dz, -dx).
    let off = seg.halfWidth + w.out + w.dodge;
    let x = p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t + dz * off * w.side, z = p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t - dx * off * w.side;
    let clear = !this.opts.blocked(x, z);
    if (!clear) {
      // Squeeze past along the kerb.
      off = seg.halfWidth + 0.35;
      x = p[i * 2] + (p[i * 2 + 2] - p[i * 2]) * t + dz * off * w.side;
      z = p[i * 2 + 1] + (p[i * 2 + 3] - p[i * 2 + 1]) * t - dx * off * w.side;
      clear = !this.opts.blocked(x, z);
    }
    out.x = x;
    out.z = z;
    out.heading = Math.atan2(w.forward ? dx : -dx, -(w.forward ? dz : -dz));
    return clear;
  }
  private readonly pp = { x: 0, z: 0, heading: 0 };

  private trySpawn(px: number, pz: number, near: boolean) {
    const a = this.rnd() * Math.PI * 2, r = (near ? 8 : SPAWN_MIN) + this.rnd() * (SPAWN_MAX - (near ? 8 : SPAWN_MIN));
    const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
    const hit = this.land.roads.nearest(x, z, 30, 3);
    if (!hit || hit.seg.cls.surface !== 'asphalt' || !this.opts.busy(hit.x, hit.z)) return;
    const index = this.graph.indexOf(hit.seg), total = this.graph.lengths[index];
    if (total < 10) return;
    const forward = this.rnd() < 0.5;
    const s = this.graph.project(hit.seg, x, z).s;
    const w: Walker = {
      seg: index, forward, d: Math.max(1, Math.min(total - 1, forward ? s : total - s)), side: this.rnd() < 0.5 ? 1 : -1,
      out: 0.65 + this.rnd() * 0.8, dodge: 0, speed: 1.05 + this.rnd() * 0.5, x: 0, z: 0, heading: 0,
      look: Math.floor(this.rnd() * 1e6), phase: this.rnd() * 6.28,
    };
    if (!this.place(w, this.pp)) return;
    w.x = this.pp.x;
    w.z = this.pp.z;
    w.heading = this.pp.heading;
    if (!near && Math.hypot(w.x - px, w.z - pz) < SPAWN_MIN) return;
    this.walkers.push(w);
  }

  populate(px: number, pz: number) {
    for (let tries = 0; tries < 800 && this.walkers.length < this.opts.count; tries++) this.trySpawn(px, pz, true);
  }

  update(dt: number, px: number, pz: number, pSpeed: number) {
    this.uTime.value += dt;
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && this.walkers.length < this.opts.count) {
      this.spawnTimer = 0.1;
      this.trySpawn(px, pz, false);
    }
    const pp = this.pp;
    for (let i = this.walkers.length - 1; i >= 0; i--) {
      const w = this.walkers[i];
      const dist = Math.hypot(w.x - px, w.z - pz);
      if (dist > RETIRE) {
        this.walkers.splice(i, 1);
        continue;
      }
      // A jeep bearing down: step well back from the road until it has gone.
      const scared = dist < 3.2 + pSpeed * 0.55 && pSpeed > 1.2;
      w.dodge += ((scared ? 2.2 : 0) - w.dodge) * (1 - Math.exp(-dt * (scared ? 9 : 1.5)));
      const total = this.graph.lengths[w.seg];
      w.d += w.speed * dt * (scared ? 0.3 : 1);
      if (w.d >= total) {
        // At the corner: carry on along another street, or turn back.
        const seg = this.land.roads.segs[w.seg];
        const j = w.forward ? seg.b : seg.a;
        const links = (this.graph.links[j] ?? []).filter((l) => l.index !== w.seg && l.seg.cls.surface === 'asphalt' && l.seg.cls.rank >= 3 && l.length > 10 && !this.graph.isBlocked(l.index));
        const next = links.length && this.rnd() < 0.7 ? links[Math.floor(this.rnd() * links.length)] : null;
        if (next) {
          w.seg = next.index;
          w.forward = next.forward;
          w.d = 0;
        } else {
          w.forward = !w.forward;
          w.side = -w.side;
          w.d = 0;
        }
      }
      if (!this.place(w, pp) || !this.opts.busy(pp.x, pp.z)) {
        // Wall ahead, or the edge of town: turn round.
        w.forward = !w.forward;
        w.side = -w.side;
        w.d = Math.max(0, total - w.d);
        if (!this.place(w, pp)) {
          this.walkers.splice(i, 1);
          continue;
        }
      }
      const k = 1 - Math.exp(-dt * 5);
      w.x += (pp.x - w.x) * k;
      w.z += (pp.z - w.z) * k;
      let dh = pp.heading - w.heading;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      w.heading += dh * k;
    }
    this.draw(px, pz);
  }

  private draw(px: number, pz: number) {
    let n = 0;
    const put = (x: number, z: number, heading: number, look: number, phase: number, stride: number) => {
      this.m.compose(this.v.set(x, this.land.heightAt(x, z) + 0.02, z), this.q.setFromAxisAngle(this.up, -heading), this.one);
      this.mesh.setMatrixAt(n, this.m);
      this.anim.setXY(n, phase, stride);
      let c = TOP_COLOURS[look % TOPS.length];
      this.top.setXYZ(n, c.r, c.g, c.b);
      c = LOW_COLOURS[Math.floor(look / 16) % LOWERS.length];
      this.low.setXYZ(n, c.r, c.g, c.b);
      c = SKIN_COLOURS[Math.floor(look / 256) % SKIN.length];
      this.skin.setXYZ(n, c.r, c.g, c.b);
      n++;
    };
    for (const w of this.walkers) put(w.x, w.z, w.heading, w.look, w.phase, w.speed / 1.4);
    for (const s of this.standing) if (Math.hypot(s.x - px, s.z - pz) < RETIRE) put(s.x, s.z, s.heading, s.look, 0, 0);
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.anim.needsUpdate = this.top.needsUpdate = this.low.needsUpdate = this.skin.needsUpdate = true;
  }
}
