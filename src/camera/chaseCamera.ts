import * as THREE from 'three';
import type { Vehicle } from '../vehicle/vehicle';

export const CAMERA = {
  distance: 7.4,
  height: 3.1,
  /** Extra distance at top speed. */
  stretch: 2.6,
  fov: 56,
  /** Extra field of view at top speed. */
  fovBoost: 26,
  /** How much the camera sides with the direction of travel rather than the nose (0..1). */
  velocityBias: 0.72,
  /** Heading follow rate, 1/s. */
  swing: 3.6,
  follow: 9,
  lookAhead: 5.5,
  shake: 1,
  topSpeed: 33,
};

const MODES = [
  { name: 'chase', dist: 1, height: 1, fov: 0 },
  { name: 'far', dist: 1.7, height: 1.7, fov: -4 },
  { name: 'bonnet', dist: 0, height: 0, fov: 12 },
] as const;

const angleDelta = (a: number, b: number) => {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

/**
 * Chase camera tuned to make speed and slides readable:
 * - follows the direction of travel more than the nose, so a drift shows the jeep's flank
 * - pulls back, widens and starts to tremble as speed builds
 * - leans a little with cornering load
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  mode = 0;
  private yaw = 0;
  private dist = CAMERA.distance;
  private fov = CAMERA.fov;
  private roll = 0;
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private time = 0;
  private started = false;
  /** 1 = full distance; less when a building is between the jeep and the camera. */
  private pull = 1;
  /** Set by the game: how far along a -> b is clear of walls taller than y (0..1). */
  sight: ((ax: number, az: number, bx: number, bz: number, y: number) => number) | null = null;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, aspect, 0.4, 9000);
  }

  nextMode() {
    this.mode = (this.mode + 1) % MODES.length;
    return MODES[this.mode].name;
  }

  snap() {
    this.started = false;
  }

  /** `ground` returns terrain height, so the camera never dips under a hillside behind the jeep. */
  update(dt: number, car: Vehicle, pos: THREE.Vector3, quat: THREE.Quaternion, ground?: (x: number, z: number) => number) {
    const C = CAMERA;
    const m = MODES[this.mode];
    this.time += dt;
    const v = car.body.linvel();
    const planar = Math.hypot(v.x, v.z);
    const speedN = Math.min(1, planar / C.topSpeed);

    // Where should the camera sit? Blend nose direction and travel direction.
    const noseYaw = car.heading;
    let wantYaw = noseYaw;
    if (planar > 2 && car.forwardSpeed > 0.5) {
      const velYaw = Math.atan2(v.x, -v.z);
      const w = C.velocityBias * Math.min(1, (planar - 2) / 6);
      wantYaw = noseYaw + angleDelta(velYaw, noseYaw) * w;
    }
    if (!this.started) this.yaw = wantYaw;
    const swing = C.swing * (0.7 + speedN * 0.9);
    this.yaw += angleDelta(wantYaw, this.yaw) * (1 - Math.exp(-swing * dt));

    const boost = speedN * speedN * (3 - 2 * speedN);
    const wantDist = C.distance * m.dist + C.stretch * boost * (m.dist > 0 ? 1 : 0);
    this.dist += (wantDist - this.dist) * (1 - Math.exp(-3 * dt));
    const wantFov = C.fov + m.fov + C.fovBoost * boost;
    this.fov += (wantFov - this.fov) * (1 - Math.exp(-2.5 * dt));

    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const cam = this.camera;
    if (m.dist === 0) {
      // Bonnet view: rigidly on the jeep.
      cam.position.set(0, 0.62, -0.25).applyQuaternion(quat).add(pos);
      this.look.set(0, 0.5, -12).applyQuaternion(quat).add(pos);
      cam.up.set(0, 1, 0).applyQuaternion(quat);
      cam.lookAt(this.look);
    } else {
      const height = C.height * m.height + boost * 0.35;
      const tx = pos.x - sin * this.dist;
      const tz = pos.z + cos * this.dist;
      const ty = pos.y + height - 0.6;
      if (!this.started) this.pos.set(tx, ty, tz);
      const k = 1 - Math.exp(-C.follow * dt);
      this.pos.x += (tx - this.pos.x) * k;
      this.pos.z += (tz - this.pos.z) * k;
      // Softer vertically, so suspension movement shows on the jeep, not the horizon.
      this.pos.y += (ty - this.pos.y) * (1 - Math.exp(-4 * dt));
      if (ground) {
        const floor = ground(this.pos.x, this.pos.z) + 1.1;
        if (this.pos.y < floor) this.pos.y = floor;
      }

      // Never look through a building: slide in along the line to the jeep, ease back out after.
      let pull = 1;
      if (this.sight) {
        const t = this.sight(pos.x, pos.z, this.pos.x, this.pos.z, this.pos.y - 0.3);
        if (t < 1) pull = Math.max(0.16, t - 0.1);
      }
      this.pull = !this.started || pull < this.pull ? pull : this.pull + (pull - this.pull) * (1 - Math.exp(-2.5 * dt));
      const px = pos.x + (this.pos.x - pos.x) * this.pull, pz = pos.z + (this.pos.z - pos.z) * this.pull;
      // Closer means higher, so the jeep stays in frame.
      const py = this.pos.y + (1 - this.pull) * 1.2;

      const ahead = C.lookAhead + planar * 0.12;
      this.look.set(pos.x + sin * ahead, pos.y + 0.75, pos.z - cos * ahead);

      // Shake: speed rumble, rough ground, tyres past the limit.
      let rough = 0, skid = 0;
      for (const w of car.wheels) {
        if (w.contact) rough = Math.max(rough, w.surface.bump);
        skid = Math.max(skid, w.skid);
      }
      const amp = C.shake * (speedN * speedN * 0.035 + rough * planar * 0.035 + Math.min(1, skid) * 0.02 * speedN);
      const t = this.time;
      cam.position.set(
        px + Math.sin(t * 47.3) * amp,
        py + Math.sin(t * 61.7 + 1.3) * amp,
        pz + Math.sin(t * 53.1 + 2.1) * amp,
      );
      cam.up.set(0, 1, 0);
      cam.lookAt(this.look);
      // Lean with cornering.
      const lateralG = (car.body.angvel().y * planar) / 9.81;
      this.roll += (THREE.MathUtils.clamp(lateralG * 0.028, -0.06, 0.06) - this.roll) * (1 - Math.exp(-4 * dt));
      cam.rotateZ(this.roll);
    }
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
    this.started = true;
  }
}
