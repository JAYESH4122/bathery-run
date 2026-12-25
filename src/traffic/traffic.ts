import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { Land } from '../world/land';
import type { RoadSeg } from '../world/roads';
import { RoadGraph } from '../world/routing';
import { trafficMaterial, vehicleKinds, type VehicleKind } from './models';

export interface TrafficOptions {
  /** Vehicles kept on the road around the player. */
  count: number;
  /** Bus stops (x, z): buses pull up at these. */
  stops?: [number, number][];
}

interface Vehicle {
  kind: number;
  seg: number;
  forward: boolean;
  /** Distance travelled along the segment in the direction of travel. */
  d: number;
  speed: number;
  /** Each driver is a little faster or slower than the next. */
  pace: number;
  x: number; y: number; z: number;
  heading: number;
  pitch: number;
  tint: THREE.Color;
  /** Seconds left standing still (bus stop, or after being bumped). */
  wait: number;
  /** Seconds spent giving way at the junction ahead. */
  yielding: number;
  /** Seconds held up behind the jeep, and how far (m, to the right) it has pulled out to get round. */
  held: number;
  shift: number;
  /** Seconds until this driver leans on the horn again. */
  honkIn: number;
  /** Stop (index into the segment's stop list) served most recently, so a bus doesn't stop twice. */
  lastStop: number;
  body: RAPIER.RigidBody | null;
  /** Where the lane says it should be this frame. */
  tx: number; tz: number;
}

const SPAWN_MIN = 130, SPAWN_MAX = 300, RETIRE = 380, SOLID_RANGE = 55;
const angleDelta = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

/**
 * Other people on the road. Each vehicle follows the road graph on the left of
 * its road, keeps a gap to the one in front, slows for junctions, and stops for
 * the jeep rather than run into it. Near the player they are solid.
 */
export class Traffic {
  readonly group = new THREE.Group();
  readonly kinds: VehicleKind[] = vehicleKinds();
  readonly vehicles: Vehicle[] = [];
  /** x, z of every vehicle, for the minimap. */
  readonly dots: Float32Array;
  private readonly meshes: THREE.InstancedMesh[];
  private readonly tints: THREE.InstancedBufferAttribute[];
  private readonly cum = new Map<number, Float32Array>();
  private readonly stopsOn = new Map<number, number[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly v = new THREE.Vector3();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private seed = 20240901;
  private spawnTimer = 0;
  enabled = true;

  constructor(
    private readonly land: Land,
    readonly graph: RoadGraph,
    readonly opts: TrafficOptions,
    private readonly rapier?: typeof RAPIER,
    private readonly world?: RAPIER.World,
  ) {
    this.group.name = 'traffic';
    this.dots = new Float32Array(opts.count * 2);
    const material = trafficMaterial();
    this.tints = [];
    this.meshes = this.kinds.map((k) => {
      const mesh = new THREE.InstancedMesh(k.geometry, material, opts.count);
      const tint = new THREE.InstancedBufferAttribute(new Float32Array(opts.count * 3), 3);
      k.geometry.setAttribute('aTint', tint);
      this.tints.push(tint);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    });
    for (const [sx, sz] of opts.stops ?? []) {
      const hit = land.roads.nearest(sx, sz, 30);
      if (!hit) continue;
      const index = graph.indexOf(hit.seg);
      const list = this.stopsOn.get(index) ?? [];
      list.push(graph.project(hit.seg, sx, sz).s);
      this.stopsOn.set(index, list);
    }
  }

  private rnd() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 4294967296;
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

  /** Lane position for a vehicle `d` metres into segment `index`, travelling `forward` (a -> b) or not. */
  lane(index: number, forward: boolean, d: number, halfWidthOfVehicle: number, out: { x: number; z: number; dx: number; dz: number }) {
    const seg = this.land.roads.segs[index], c = this.cumOf(index), p = seg.pts;
    const total = c[c.length - 1];
    const s = Math.max(0, Math.min(total, forward ? d : total - d));
    let lo = 0, hi = c.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (c[mid] <= s) lo = mid;
      else hi = mid - 1;
    }
    const len = c[lo + 1] - c[lo] || 1, t = (s - c[lo]) / len;
    let dx = (p[lo * 2 + 2] - p[lo * 2]) / len, dz = (p[lo * 2 + 3] - p[lo * 2 + 1]) / len;
    if (!forward) {
      dx = -dx;
      dz = -dz;
    }
    // Keep left: the left of travel is (dz, -dx). On a lane too narrow for two, hug the edge.
    const off = seg.oneway !== 0 ? 0 : Math.max(0.35, Math.min(seg.halfWidth * 0.5, seg.halfWidth - halfWidthOfVehicle - 0.15));
    out.x = p[lo * 2] + (p[lo * 2 + 2] - p[lo * 2]) * t + dz * off;
    out.z = p[lo * 2 + 1] + (p[lo * 2 + 3] - p[lo * 2 + 1]) * t - dx * off;
    out.dx = dx;
    out.dz = dz;
    return out;
  }
  private readonly lp = { x: 0, z: 0, dx: 0, dz: 0 };

  private usable(seg: RoadSeg, kind: VehicleKind) {
    return seg.cls.surface === 'asphalt' && seg.cls.rank >= kind.minRank;
  }

  private trySpawn(px: number, pz: number, anywhere: boolean) {
    const a = this.rnd() * Math.PI * 2, r = anywhere ? 25 + this.rnd() * SPAWN_MAX : SPAWN_MIN + this.rnd() * (SPAWN_MAX - SPAWN_MIN);
    const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
    const pick = this.rnd();
    let kind = pick < 0.42 ? 0 : pick < 0.8 ? 1 : 2;
    const hit = this.land.roads.nearest(x, z, 40, this.kinds[kind].minRank);
    if (!hit) return;
    if (!this.usable(hit.seg, this.kinds[kind])) {
      if (kind !== 2) return;
      kind = 1;
      if (!this.usable(hit.seg, this.kinds[kind])) return;
    }
    const index = this.graph.indexOf(hit.seg);
    if (this.graph.isBlocked(index)) return;
    const total = this.graph.lengths[index];
    if (total < 12) return;
    const forward = hit.seg.oneway !== 0 ? hit.seg.oneway > 0 : this.rnd() < 0.5;
    const s = this.graph.project(hit.seg, x, z).s;
    const d = Math.max(4, Math.min(total - 4, forward ? s : total - s));
    const k = this.kinds[kind];
    this.lane(index, forward, d, k.width / 2, this.lp);
    if (!anywhere && Math.hypot(this.lp.x - px, this.lp.z - pz) < SPAWN_MIN * 0.8) return;
    for (const o of this.vehicles) if (Math.hypot(o.x - this.lp.x, o.z - this.lp.z) < 16) return;
    this.vehicles.push({
      kind, seg: index, forward, d, speed: k.cruise * 0.6, pace: 0.82 + this.rnd() * 0.36,
      x: this.lp.x, y: this.land.roadSurfaceAt(this.lp.x, this.lp.z), z: this.lp.z,
      heading: Math.atan2(this.lp.dx, -this.lp.dz), pitch: 0,
      tint: new THREE.Color(k.tints[Math.floor(this.rnd() * k.tints.length)]),
      wait: 0, yielding: 0, held: 0, shift: 0, honkIn: 0.5 + this.rnd() * 1.1, lastStop: -1, body: null, tx: this.lp.x, tz: this.lp.z,
    });
  }

  private retire(i: number) {
    const v = this.vehicles[i];
    if (v.body && this.world) this.world.removeRigidBody(v.body);
    this.vehicles.splice(i, 1);
  }

  /** Take everything off a road (it has just been blocked). */
  clearSegment(index: number) {
    for (let i = this.vehicles.length - 1; i >= 0; i--) if (this.vehicles[i].seg === index) this.retire(i);
  }
  clear() {
    for (let i = this.vehicles.length - 1; i >= 0; i--) this.retire(i);
  }
  /** Horns sounded since the list was last emptied: where, and what kind of vehicle. */
  readonly honks: { x: number; z: number; kind: number }[] = [];

  /** Make room: retire anything within `radius` of a point (the jeep is about to be set down there). */
  clearAround(x: number, z: number, radius: number) {
    for (let i = this.vehicles.length - 1; i >= 0; i--) if (Math.hypot(this.vehicles[i].x - x, this.vehicles[i].z - z) < radius) this.retire(i);
  }

  /** Fill the streets at once (at the start, before anyone is looking). */
  populate(px: number, pz: number) {
    for (let tries = 0; tries < 600 && this.vehicles.length < this.opts.count; tries++) this.trySpawn(px, pz, false);
  }

  private nextRoad(v: Vehicle) {
    const seg = this.land.roads.segs[v.seg], kind = this.kinds[v.kind];
    const j = v.forward ? seg.b : seg.a;
    const links = this.graph.links[j] ?? [];
    let total = 0;
    const ok: { index: number; forward: boolean; w: number }[] = [];
    for (const l of links) {
      if (l.index === v.seg || this.graph.isBlocked(l.index) || !RoadGraph.allowed(l) || !this.usable(l.seg, kind) || l.length < 6) continue;
      // Bigger roads draw more of the traffic.
      const w = l.seg.cls.rank * l.seg.cls.rank;
      ok.push({ index: l.index, forward: l.forward, w });
      total += w;
    }
    if (!ok.length) return null;
    let r = this.rnd() * total;
    for (const o of ok) if ((r -= o.w) <= 0) return o;
    return ok[ok.length - 1];
  }

  /**
   * Advance everything. (px, pz) is the jeep, (pvx, pvz) its velocity; `collide` moves the solid bodies.
   */
  update(dt: number, px: number, pz: number, pSpeed = 0) {
    if (!this.enabled) {
      for (const m of this.meshes) m.count = 0;
      return;
    }
    // Keep the streets topped up, a few attempts a second.
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0 && this.vehicles.length < this.opts.count) {
      this.spawnTimer = 0.15;
      this.trySpawn(px, pz, false);
    }
    const land = this.land, lp = this.lp;
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i], kind = this.kinds[v.kind];
      const dist = Math.hypot(v.x - px, v.z - pz);
      if (dist > RETIRE || this.graph.isBlocked(v.seg)) {
        // A blocked road empties only when nobody is near enough to see it happen.
        if (dist > RETIRE || dist > 120) {
          this.retire(i);
          continue;
        }
      }
      const seg = land.roads.segs[v.seg], total = this.graph.lengths[v.seg];
      const rankPace = seg.cls.rank >= 7 ? 1 : seg.cls.rank >= 5 ? 0.78 : 0.55;
      let want = kind.cruise * v.pace * rankPace;
      const fx = Math.sin(v.heading), fz = -Math.cos(v.heading);
      // Ease off for the junction ahead.
      const left = total - v.d;
      if (left < 22) want *= 0.5 + 0.5 * (left / 22);
      // Give way there: whoever is nearer the middle of the junction goes first.
      let giveWay = false;
      if (left < 16 && left > 2.5 && v.yielding < 4) {
        const p = seg.pts, e = v.forward ? p.length - 2 : 0;
        const jx = p[e], jz = p[e + 1];
        for (const o of this.vehicles) {
          if (o === v || (o.seg === v.seg && o.forward === v.forward) || o.speed < 0.5 && o.wait > 0) continue;
          const od = Math.hypot(o.x - jx, o.z - jz);
          if (od < 11 && od < left - 0.5) {
            giveWay = true;
            break;
          }
        }
      }
      if (giveWay) {
        v.yielding += dt;
        want = Math.min(want, Math.max(0, (left - 5) * 0.9));
      } else if (left > 16) v.yielding = 0;
      // Hold a gap to whoever is ahead in the same lane (or just round the corner, close by).
      for (const o of this.vehicles) {
        if (o === v) continue;
        const ox = o.x - v.x, oz = o.z - v.z;
        const ahead = ox * fx + oz * fz;
        if (ahead <= 0 || ahead > 28) continue;
        const side = Math.abs(ox * fz - oz * fx);
        const sameWay = Math.cos(o.heading - v.heading) > 0.3;
        if (side > (sameWay ? 1.7 : 1.1)) continue;
        const gap = ahead - (kind.length + this.kinds[o.kind].length) / 2;
        want = Math.min(want, gap < 1.6 ? 0 : (gap - 1.6) * 0.9 + (sameWay ? o.speed * 0.5 : 0));
      }
      // The jeep: stop short of it, whatever it is doing there.
      {
        const ox = px - v.x, oz = pz - v.z;
        const ahead = ox * fx + oz * fz, side = Math.abs(ox * fz - oz * fx);
        const inWay = ahead > -1 && ahead < 9 + v.speed * 1.6 + kind.length / 2 && side < kind.width / 2 + 1.5;
        if (inWay) {
          const gap = ahead - kind.length / 2 - 2.2;
          want = Math.min(want, gap < 2 ? 0 : (gap - 2) * 0.8);
        }
        // A jeep that just sits there gets driven round, as it would in town: wait a moment,
        // check nothing is coming, pull out, pass slowly, pull back in.
        let target = 0;
        const near = ahead > -(kind.length / 2 + 4) && ahead < 30;
        if (near && pSpeed < 1.5 && (inWay || v.shift !== 0)) {
          v.held += dt;
          // Held up: a horn, then another if nothing changes.
          if (inWay && (v.honkIn -= dt) <= 0) {
            v.honkIn = 3.5 + this.rnd() * 5;
            this.honks.push({ x: v.x, z: v.z, kind: v.kind });
          }
          if (v.held > 1.4) {
            // The jeep's offset to the left of this vehicle's lane line.
            const jl = ox * fz - oz * fx - v.shift;
            const need = kind.width / 2 + 1.75;
            const laneOff = seg.oneway !== 0 ? 0 : Math.max(0.35, Math.min(seg.halfWidth * 0.5, seg.halfWidth - kind.width / 2 - 0.15));
            const right = need + jl, left = -(need - jl);
            const maxRight = laneOff + seg.halfWidth - kind.width / 2 + 0.2, maxLeft = -(seg.halfWidth - laneOff - kind.width / 2 + 0.2);
            const pick = right <= maxRight && (left < maxLeft || right <= -left) ? right : left >= maxLeft ? left : NaN;
            let clear = !Number.isNaN(pick);
            if (clear && pick > 0.6) {
              // Pulling out toward the oncoming lane: only with nothing coming.
              for (const o of this.vehicles) {
                if (o === v || Math.cos(o.heading - v.heading) > 0) continue;
                const oa = (o.x - v.x) * fx + (o.z - v.z) * fz;
                if (oa > -4 && oa < 45 && Math.abs((o.x - v.x) * fz - (o.z - v.z) * fx) < seg.halfWidth * 2 + 2) clear = false;
              }
            }
            // Once out, stay out until past; never start a pass that cannot be finished.
            if (clear || Math.abs(v.shift) > 0.5) target = Number.isNaN(pick) ? v.shift : pick;
          }
        } else {
          v.held = 0;
          v.honkIn = 0.5 + this.rnd() * 1.1;
        }
        v.shift += Math.max(-1.6 * dt, Math.min(1.6 * dt, target - v.shift));
        if (Math.abs(v.shift) < 0.01 && target === 0) v.shift = 0;
        if (v.shift !== 0) want = Math.min(want, 4.5);
        // Bumped: sit still for a moment (and let the jeep sort itself out).
        if (dist < kind.length / 2 + 1.2 && Math.abs(ahead) < kind.length / 2 + 1.4 && side < kind.width / 2 + 1.1 && pSpeed > 1) {
          if (v.wait <= 0) this.honks.push({ x: v.x, z: v.z, kind: v.kind });
          v.wait = Math.max(v.wait, 2.5);
        }
      }
      // Buses pull up at stops.
      if (v.kind === 2) {
        const stops = this.stopsOn.get(v.seg);
        if (stops) {
          for (let k = 0; k < stops.length; k++) {
            const sd = v.forward ? stops[k] : total - stops[k];
            const key = v.seg * 16 + k;
            if (key === v.lastStop || sd < v.d - 1) continue;
            const to = sd - v.d;
            if (to < 30) want = Math.min(want, Math.max(0.6, to * 0.45));
            if (to < 1.2) {
              v.wait = 5 + this.rnd() * 4;
              v.lastStop = key;
            }
          }
        }
      }
      if (v.wait > 0) {
        v.wait -= dt;
        want = 0;
      }
      const dv = want - v.speed;
      v.speed = Math.max(0, v.speed + Math.max(-7 * dt, Math.min(1.7 * dt, dv)));
      v.d += v.speed * dt;
      if (v.d >= total) {
        const next = this.nextRoad(v);
        if (next) {
          v.d -= total;
          v.seg = next.index;
          v.forward = next.forward;
        } else if (dist > 90 || seg.oneway !== 0) {
          this.retire(i);
          continue;
        } else {
          // Dead end with someone watching: turn round and go back.
          v.d = 0;
          v.forward = !v.forward;
        }
      }
      this.lane(v.seg, v.forward, v.d, kind.width / 2, lp);
      lp.x -= lp.dz * v.shift;
      lp.z += lp.dx * v.shift;
      v.tx = lp.x;
      v.tz = lp.z;
      // The body trails its lane point a little, which rounds off the corners.
      const k = 1 - Math.exp(-dt * (2.2 + v.speed * 0.45));
      v.x += (lp.x - v.x) * k;
      v.z += (lp.z - v.z) * k;
      const wantHeading = v.speed > 0.3 && Math.hypot(lp.x - v.x, lp.z - v.z) > 0.4 ? Math.atan2(lp.x - v.x + lp.dx * 3, -(lp.z - v.z + lp.dz * 3)) : Math.atan2(lp.dx, -lp.dz);
      v.heading += angleDelta(wantHeading, v.heading) * (1 - Math.exp(-dt * 5));
      const y = land.roadSurfaceAt(v.x, v.z);
      v.y += (y - v.y) * (1 - Math.exp(-dt * 12));
      if (dist < 160) {
        const half = kind.length * 0.4;
        const rise = land.roadSurfaceAt(v.x + fx * half, v.z + fz * half) - land.roadSurfaceAt(v.x - fx * half, v.z - fz * half);
        v.pitch += (Math.atan2(rise, half * 2) - v.pitch) * (1 - Math.exp(-dt * 8));
      }
      this.solid(v, kind, dist < SOLID_RANGE);
    }
    this.draw();
  }

  private solid(v: Vehicle, kind: VehicleKind, on: boolean) {
    if (!this.world || !this.rapier) return;
    if (!on) {
      if (v.body) {
        this.world.removeRigidBody(v.body);
        v.body = null;
      }
      return;
    }
    const half = -v.heading / 2;
    const rot = { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
    const pos = { x: v.x, y: v.y + kind.height / 2 + 0.15, z: v.z };
    if (!v.body) {
      v.body = this.world.createRigidBody(this.rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(pos.x, pos.y, pos.z).setRotation(rot));
      this.world.createCollider(this.rapier.ColliderDesc.cuboid(kind.width / 2, kind.height / 2 - 0.1, kind.length / 2).setFriction(0.4).setRestitution(0.1), v.body);
    } else {
      v.body.setNextKinematicTranslation(pos);
      v.body.setNextKinematicRotation(rot);
    }
  }

  private draw() {
    const counts = this.kinds.map(() => 0);
    this.vehicles.forEach((v, i) => {
      const n = counts[v.kind]++;
      this.e.set(v.pitch, -v.heading, 0);
      this.m.compose(this.v.set(v.x, v.y, v.z), this.q.setFromEuler(this.e), this.one);
      this.meshes[v.kind].setMatrixAt(n, this.m);
      this.tints[v.kind].setXYZ(n, v.tint.r, v.tint.g, v.tint.b);
      this.dots[i * 2] = v.x;
      this.dots[i * 2 + 1] = v.z;
    });
    this.meshes.forEach((mesh, k) => {
      mesh.count = counts[k];
      mesh.instanceMatrix.needsUpdate = true;
      this.tints[k].needsUpdate = true;
    });
  }
}
