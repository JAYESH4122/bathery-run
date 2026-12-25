import type RAPIER from '@dimforge/rapier3d-compat';
import { SURFACES, type GroundSample, type SurfaceInfo, type VehicleConfig } from './config';

type Rapier = typeof RAPIER;

export interface DriveInput {
  /** 0..1 */
  throttle: number;
  /** 0..1 */
  brake: number;
  /** -1 (left) .. 1 (right) */
  steer: number;
  handbrake: boolean;
}

export interface WheelState {
  /** Local mount position. */
  lx: number;
  lz: number;
  front: boolean;
  contact: boolean;
  /** Current suspension length (mount to wheel centre). */
  length: number;
  compression: number;
  load: number;
  /** Contact point, world. */
  cx: number;
  cy: number;
  cz: number;
  /** Ground normal at the contact point. */
  nx: number;
  ny: number;
  nz: number;
  /** Lateral slip angle, rad. */
  slipAngle: number;
  /** 0..1+, how far past the grip limit this tyre is. Drives skid marks, smoke and sound. */
  skid: number;
  /** Wheel rotation for rendering, rad. */
  spin: number;
  spinVel: number;
  locked: boolean;
  surface: SurfaceInfo;
  /** Last tyre forces, N (telemetry). */
  fLong: number;
  fLat: number;
}

export type SurfaceQuery = (x: number, z: number) => SurfaceInfo;
export type GroundQuery = (x: number, z: number, out: GroundSample) => void;

const G = 9.81;
const DEG = Math.PI / 180;

const TORQUE_CURVE: [number, number][] = [
  [600, 0.55],
  [1200, 0.86],
  [1900, 1.0],
  [3000, 0.97],
  [3900, 0.82],
  [4600, 0.55],
  [5200, 0.0],
];

function torqueAt(rpm: number): number {
  if (rpm <= TORQUE_CURVE[0][0]) return TORQUE_CURVE[0][1];
  for (let i = 1; i < TORQUE_CURVE.length; i++) {
    const [r1, t1] = TORQUE_CURVE[i];
    if (rpm <= r1) {
      const [r0, t0] = TORQUE_CURVE[i - 1];
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return 0;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Tyre cornering curve: normalised force for normalised slip (1 = peak).
 * Rises to 1, then falls to `slide` so a slide is sustainable but slower than gripping.
 */
function slipCurve(s: number, slide: number): number {
  if (s <= 1) return 1.5 * s - 0.5 * s * s * s;
  const t = clamp((s - 1) / 2.5, 0, 1);
  return 1 - (1 - slide) * t * t * (3 - 2 * t);
}

/**
 * A raycast jeep: one rigid body, four suspension rays, our own tyre model.
 * Call `step` once per fixed physics tick, immediately before `world.step()`.
 */
export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly wheels: WheelState[];

  /** Current front wheel angle, rad, positive = right. */
  steerAngle = 0;
  private driverSteer = 0;
  private casterSteer = 0;
  /** -1 reverse, 1..n forward. */
  gear = 1;
  rpm: number;
  /** Forward speed along the body, m/s. */
  forwardSpeed = 0;
  speed = 0;
  /** Angle between where the jeep points and where it is going, rad. */
  bodySlip = 0;
  /** 0..1 torque actually being delivered, for audio. */
  engineLoad = 0;
  shifting = 0;
  /** Seconds spent upside down or on its side. */
  flippedFor = 0;
  airborne = false;

  // Basis vectors, refreshed each step.
  fx = 0; fy = 0; fz = -1;
  rx = 1; ry = 0; rz = 0;
  ux = 0; uy = 1; uz = 0;

  private readonly ray: RAPIER.Ray;
  private groundAt: GroundQuery = (_x, _z, out) => {
    out.surface = SURFACES.asphalt;
    out.lift = 0;
  };
  private readonly sample: GroundSample = { surface: SURFACES.asphalt, lift: 0 };

  constructor(
    rapier: Rapier,
    private readonly world: RAPIER.World,
    readonly cfg: VehicleConfig,
  ) {
    const c = cfg;
    const desc = rapier.RigidBodyDesc.dynamic()
      .setTranslation(0, this.restHeight() + 0.05, 0)
      .setCanSleep(false)
      .setLinearDamping(0)
      .setAngularDamping(0.05)
      .setCcdEnabled(true);
    this.body = world.createRigidBody(desc);
    const col = rapier.ColliderDesc.cuboid(0.8, 0.4, 1.85)
      .setTranslation(0, 0.12, 0)
      .setDensity(0)
      .setFriction(0.4)
      .setRestitution(0.1);
    world.createCollider(col, this.body);
    this.applyMass();

    const hx = c.track / 2;
    const hz = c.wheelbase / 2;
    const mk = (lx: number, lz: number, front: boolean): WheelState => ({
      lx, lz, front,
      contact: false,
      length: c.suspRest,
      compression: 0,
      load: 0,
      cx: 0, cy: 0, cz: 0,
      nx: 0, ny: 1, nz: 0,
      slipAngle: 0,
      skid: 0,
      spin: 0,
      spinVel: 0,
      locked: false,
      surface: SURFACES.asphalt,
      fLong: 0,
      fLat: 0,
    });
    this.wheels = [mk(-hx, -hz, true), mk(hx, -hz, true), mk(-hx, hz, false), mk(hx, hz, false)];
    this.rpm = c.idleRpm;
    this.ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  }

  /** Same surface everywhere, or one that only depends on position. */
  setSurfaceQuery(q: SurfaceQuery) {
    this.groundAt = (x, z, out) => {
      out.surface = q(x, z);
      out.lift = 0;
    };
  }

  /** Full ground query: surface type plus how far the driving surface stands above the collider. */
  setGroundQuery(q: GroundQuery) {
    this.groundAt = q;
  }

  /** Re-apply mass properties after the config changed (tuning panel). */
  applyMass() {
    const c = this.cfg;
    const w = 1.7, h = 1.4, l = 3.7;
    const k = c.mass / 12;
    this.body.setAdditionalMassProperties(
      c.mass,
      { x: 0, y: c.comY, z: c.comZ },
      {
        x: k * (h * h + l * l) * c.inertiaScale[0],
        y: k * (w * w + l * l) * c.inertiaScale[1],
        z: k * (w * w + h * h) * c.inertiaScale[2],
      },
      { x: 0, y: 0, z: 0, w: 1 },
      true,
    );
  }

  private springRate() {
    const wn = 2 * Math.PI * this.cfg.suspFreq;
    return (this.cfg.mass / 4) * wn * wn;
  }

  /** Body origin height above flat ground when settled. */
  restHeight() {
    const c = this.cfg;
    const sag = ((c.mass / 4) * G) / this.springRate();
    return c.wheelRadius + (c.suspRest - sag) - c.mountY;
  }

  /** Put the jeep down at a position, facing `heading` (rad, 0 = north/-z, positive = clockwise from above). */
  place(x: number, groundY: number, z: number, heading: number) {
    const half = -heading / 2;
    this.body.setTranslation({ x, y: groundY + this.restHeight() + 0.03, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.resetState();
  }

  /** Put the jeep down with a full orientation, e.g. matched to the slope it lands on. */
  placePose(x: number, y: number, z: number, q: { x: number; y: number; z: number; w: number }) {
    this.body.setTranslation({ x, y, z }, true);
    this.body.setRotation(q, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.resetState();
  }

  private resetState() {
    this.steerAngle = this.driverSteer = this.casterSteer = 0;
    this.gear = 1;
    this.rpm = this.cfg.idleRpm;
    this.flippedFor = 0;
    for (const w of this.wheels) {
      w.spinVel = 0;
      w.skid = 0;
    }
  }

  get heading() {
    return Math.atan2(this.fx, -this.fz);
  }

  step(input: DriveInput, dt: number) {
    const c = this.cfg;
    const body = this.body;
    const p = body.translation();
    const q = body.rotation();
    const v = body.linvel();
    const av = body.angvel();
    const com = body.worldCom();

    // Basis from quaternion.
    const { x: qx, y: qy, z: qz, w: qw } = q;
    this.rx = 1 - 2 * (qy * qy + qz * qz);
    this.ry = 2 * (qx * qy + qz * qw);
    this.rz = 2 * (qx * qz - qy * qw);
    this.ux = 2 * (qx * qy - qz * qw);
    this.uy = 1 - 2 * (qx * qx + qz * qz);
    this.uz = 2 * (qy * qz + qx * qw);
    this.fx = -2 * (qx * qz + qy * qw);
    this.fy = -2 * (qy * qz - qx * qw);
    this.fz = -(1 - 2 * (qx * qx + qy * qy));
    const { fx, fy, fz, rx, ry, rz, ux, uy, uz } = this;

    const vFwd = v.x * fx + v.y * fy + v.z * fz;
    const vRight = v.x * rx + v.y * ry + v.z * rz;
    this.forwardSpeed = vFwd;
    this.speed = Math.hypot(v.x, v.y, v.z);
    const planar = Math.hypot(vFwd, vRight);
    this.bodySlip = planar > 2 ? Math.atan2(vRight, Math.abs(vFwd)) : 0;

    // ---- Driver intent: forward / reverse ----
    let throttle = clamp(input.throttle, 0, 1);
    let brake = clamp(input.brake, 0, 1);
    if (this.gear > 0 && brake > 0.1 && throttle < 0.1 && vFwd < 0.6) this.gear = -1;
    else if (this.gear < 0 && throttle > 0.1 && vFwd > -0.6) this.gear = 1;
    if (this.gear < 0) {
      const t = throttle;
      throttle = brake;
      brake = t;
    }

    // ---- Steering ----
    const speedAbs = Math.abs(vFwd);
    const lock = c.steerLock * DEG;
    // Angle that would use all available grip at this speed, with some overdrive.
    const gripAngle = Math.atan((c.wheelbase * G * c.gripFront) / Math.max(speedAbs * speedAbs, 1)) * c.steerOverdrive + 2.5 * DEG;
    const slideAmount = clamp((Math.abs(this.bodySlip) - c.slideOnset * DEG) / (12 * DEG), 0, 1);
    // In a slide the driver's authority shrinks to a small angle around "wheels pointing
    // where we're going", so steering input sets the drift angle instead of causing a spin.
    const limit = Math.min(lock, gripAngle + (c.driftSteer * DEG - gripAngle) * slideAmount);
    const steerIn = clamp(input.steer, -1, 1);
    const into = clamp(-steerIn * Math.sign(this.bodySlip), 0, 1);
    // Caster: in a slide the front wheels self-align with the direction of travel.
    const casterAngle = vFwd > 3 ? this.bodySlip * (c.caster + c.driftStability * into) * slideAmount : 0;
    // The driver's part is rate limited (hands on a wheel); the caster part is quick (physics).
    const driverTarget = steerIn * limit;
    const returning = Math.abs(driverTarget) < Math.abs(this.driverSteer) || driverTarget * this.driverSteer < 0;
    const rate = (returning ? c.steerReturn : c.steerSpeed) * dt;
    this.driverSteer += clamp(driverTarget - this.driverSteer, -rate, rate);
    this.casterSteer += (casterAngle - this.casterSteer) * Math.min(1, dt * 18);
    // Countersteer is allowed a little past normal lock so big slides stay catchable.
    const slideLock = lock + 12 * DEG * slideAmount;
    this.steerAngle = clamp(this.driverSteer + this.casterSteer, -slideLock, slideLock);
    const cs = Math.cos(this.steerAngle);
    const sn = Math.sin(this.steerAngle);

    // ---- Suspension rays ----
    const k = this.springRate();
    const crit = 2 * Math.sqrt(k * (c.mass / 4));
    const rayLen = c.suspRest + c.wheelRadius;
    let contacts = 0;
    for (const w of this.wheels) {
      const mx = p.x + rx * w.lx + ux * c.mountY + fx * -w.lz;
      const my = p.y + ry * w.lx + uy * c.mountY + fy * -w.lz;
      const mz = p.z + rz * w.lx + uz * c.mountY + fz * -w.lz;
      this.ray.origin.x = mx; this.ray.origin.y = my; this.ray.origin.z = mz;
      this.ray.dir.x = -ux; this.ray.dir.y = -uy; this.ray.dir.z = -uz;
      const hit = uy > 0.05 ? this.world.castRayAndGetNormal(this.ray, rayLen + 0.5, true, undefined, undefined, undefined, body) : null;
      const prev = w.compression;
      w.contact = false;
      w.load = 0;
      if (hit) {
        const gx = mx - ux * hit.timeOfImpact;
        const gz = mz - uz * hit.timeOfImpact;
        this.groundAt(gx, gz, this.sample);
        const surf = this.sample.surface;
        w.surface = surf;
        const bump = surf.bump > 0 ? surf.bump * (Math.sin(gx * 1.9) * Math.sin(gz * 1.4) + 0.6 * Math.sin(gx * 0.7 + gz * 1.1)) : 0;
        // A road stands a little proud of the ground collider; lift is vertical, the ray may not be.
        const toi = hit.timeOfImpact - bump - this.sample.lift * uy;
        w.nx = hit.normal.x; w.ny = hit.normal.y; w.nz = hit.normal.z;
        if (w.ny < 0) { w.nx = -w.nx; w.ny = -w.ny; w.nz = -w.nz; }
        if (toi < rayLen) {
          w.contact = true;
          contacts++;
          w.length = Math.max(toi - c.wheelRadius, c.suspRest - c.suspTravel);
          w.compression = c.suspRest - (toi - c.wheelRadius);
          const vel = (w.compression - prev) / dt;
          const damp = (vel > 0 ? c.dampBump : c.dampRebound) * crit;
          let f = k * w.compression + damp * clamp(vel, -4, 4);
          // Bump stop.
          const over = w.compression - c.suspTravel;
          if (over > 0) f += k * 6 * over;
          w.load = Math.max(0, f);
          w.cx = mx - ux * toi;
          w.cy = my - uy * toi;
          w.cz = mz - uz * toi;
        }
      }
      if (!w.contact) {
        w.length = Math.min(w.length + 2.5 * dt, c.suspRest);
        w.compression = c.suspRest - w.length;
        w.skid = 0;
        w.slipAngle = 0;
      }
    }
    this.airborne = contacts === 0;

    // Anti-roll bars: move load from the extended side to the compressed side.
    for (let a = 0; a < 4; a += 2) {
      const l = this.wheels[a];
      const r = this.wheels[a + 1];
      if (l.contact && r.contact) {
        const t = clamp(c.antiRoll * (l.compression - r.compression), -0.8 * r.load, 0.8 * l.load) ;
        l.load += t;
        r.load -= t;
      }
    }

    // ---- Engine and gearbox ----
    const ratio = (this.gear < 0 ? c.reverseGear : c.gears[this.gear - 1]) * c.finalDrive;
    const rearL = this.wheels[2];
    const rearR = this.wheels[3];
    const drivenSpin = (Math.abs(rearL.spinVel) + Math.abs(rearR.spinVel)) / 2;
    const rpmFromWheels = (drivenSpin * ratio * 60) / (2 * Math.PI);
    const rpmTarget = clamp(Math.max(rpmFromWheels, c.idleRpm + throttle * 500), c.idleRpm, c.redlineRpm + 300);
    this.rpm += (rpmTarget - this.rpm) * Math.min(1, dt * 14);

    if (this.shifting > 0) this.shifting -= dt;
    if (this.gear > 0 && this.shifting <= 0 && !this.airborne) {
      const roadRpm = ((speedAbs / c.wheelRadius) * ratio * 60) / (2 * Math.PI);
      if (roadRpm > c.shiftUpRpm && this.gear < c.gears.length) {
        this.gear++;
        this.shifting = c.shiftTime;
      } else if (this.gear > 1) {
        const lowerRpm = (roadRpm / c.gears[this.gear - 1]) * c.gears[this.gear - 2];
        const kickdown = throttle > 0.85 && lowerRpm < c.shiftUpRpm * 0.82;
        if (roadRpm < c.shiftDownRpm || kickdown) {
          this.gear--;
          this.shifting = c.shiftTime * 0.7;
        }
      }
    }
    let power = this.shifting > 0 ? 0 : throttle * (1 - c.slideThrottleCut * slideAmount);
    if (this.gear < 0 && vFwd < -c.reverseMax) power = 0;
    const limiter = this.rpm > c.redlineRpm ? 0 : 1;
    let driveTorque = c.maxTorque * torqueAt(this.rpm) * power * limiter * ratio;
    // Engine braking when off the throttle.
    const engineBrakeForce = throttle < 0.05 ? (c.engineBrake * c.maxTorque * ratio * clamp(this.rpm / c.redlineRpm, 0, 1)) / c.wheelRadius : 0;
    if (this.gear < 0) driveTorque = -driveTorque;
    this.engineLoad += (power * limiter - this.engineLoad) * Math.min(1, dt * 10);
    const driveForceTotal = driveTorque / c.wheelRadius;

    // ---- Tyres ----
    let Fx = 0, Fy = 0, Fz = 0;
    let Tx = 0, Ty = 0, Tz = 0;
    const cancelMass = (c.mass / 4) * 0.95;
    const staticLoad = (c.mass * G) / 4;
    const comHeightRelief = (w: WheelState, relief: number) => {
      // Height from the contact patch up toward the centre of mass.
      const h = (com.x - w.cx) * ux + (com.y - w.cy) * uy + (com.z - w.cz) * uz;
      return Math.max(0, h) * relief;
    };

    // Hill hold: with no pedal pressed and almost no speed, the jeep stays where it is.
    const hold = throttle < 0.05 && brake < 0.05 ? 1 - clamp((this.speed - 0.25) / 0.9, 0, 1) : 0;

    for (const w of this.wheels) {
      const wr = c.wheelRadius;
      if (!w.contact) {
        // Free-spinning wheel in the air.
        const target = w.front ? w.spinVel : this.gear < 0 ? -throttle * 30 : throttle * 60;
        w.spinVel += (target - w.spinVel) * Math.min(1, dt * 2);
        w.spin += w.spinVel * dt;
        continue;
      }
      // Suspension force along body up.
      const fs = w.load;
      let ax = ux * fs, ay = uy * fs, az = uz * fs;
      let px = w.cx, py = w.cy, pz = w.cz;
      // Accumulate (force at point) -> force + torque about COM.
      const add = () => {
        Fx += ax; Fy += ay; Fz += az;
        const lx = px - com.x, ly = py - com.y, lz = pz - com.z;
        Tx += ly * az - lz * ay;
        Ty += lz * ax - lx * az;
        Tz += lx * ay - ly * ax;
      };
      add();

      // Wheel heading, projected onto the ground under this tyre.
      const { nx, ny, nz } = w;
      let wfx = fx, wfy = fy, wfz = fz;
      if (w.front) {
        wfx = fx * cs + rx * sn; wfy = fy * cs + ry * sn; wfz = fz * cs + rz * sn;
      }
      const along = wfx * nx + wfy * ny + wfz * nz;
      wfx -= nx * along; wfy -= ny * along; wfz -= nz * along;
      const fl = Math.hypot(wfx, wfy, wfz) || 1;
      wfx /= fl; wfy /= fl; wfz /= fl;
      // Sideways = forward x normal (points to the jeep's right).
      const wsx = wfy * nz - wfz * ny, wsy = wfz * nx - wfx * nz, wsz = wfx * ny - wfy * nx;

      // Contact patch velocity.
      const lx = w.cx - com.x, ly = w.cy - com.y, lz = w.cz - com.z;
      const pvx = v.x + av.y * lz - av.z * ly;
      const pvy = v.y + av.z * lx - av.x * lz;
      const pvz = v.z + av.x * ly - av.y * lx;
      const vLong = pvx * wfx + pvy * wfy + pvz * wfz;
      const vLat = pvx * wsx + pvy * wsy + pvz * wsz;

      const gripAxle = w.front ? c.gripFront : c.gripRear;
      const loadFactor = clamp(1 - c.loadSensitivity * (w.load / staticLoad - 1), 0.6, 1.15);
      const fMax = w.load * gripAxle * w.surface.grip * loadFactor;

      let fLong = 0;
      let fLat = 0;
      const handbrake = input.handbrake && !w.front;
      w.locked = false;

      if (handbrake) {
        // Locked wheel: friction simply opposes the direction of sliding.
        w.locked = true;
        const sp = Math.hypot(vLong, vLat);
        if (sp > 1e-4) {
          const f = Math.min(fMax * c.handbrakeGrip, (sp * cancelMass) / dt);
          fLong = (-vLong / sp) * f;
          fLat = (-vLat / sp) * f;
        }
        w.slipAngle = Math.atan2(vLat, Math.abs(vLong) + 0.5);
        w.skid = clamp(sp / 4, 0, 1.5);
        w.spinVel = 0;
      } else {
        // Longitudinal demand.
        const share = w.front ? c.frontDrive / 2 : (1 - c.frontDrive) / 2;
        let demand = driveForceTotal * share;
        const brakeShare = (w.front ? c.brakeBias : 1 - c.brakeBias) / 2;
        const rollF = c.rolling * w.surface.drag * w.load * (1 + Math.abs(vLong) * 0.06 * (w.surface.drag - 1));
        let resist: number = brake * c.brakeForce * brakeShare + rollF + (share > 0 ? engineBrakeForce * share : 0);
        // Resistance can stop the wheel but never push it backwards.
        resist = Math.min(resist, (Math.abs(vLong) * cancelMass) / dt);
        demand -= Math.sign(vLong) * resist;
        fLong = clamp(demand, -fMax, fMax);
        const longUse = fMax > 1 ? fLong / fMax : 0;
        const spinning = Math.abs(demand) > fMax && share > 0 && power > 0;

        // Lateral.
        let latCap = fMax * Math.sqrt(Math.max(0.05, 1 - c.combinedSlip * longUse * longUse));
        // Power slide: once the tail is out, throttle keeps the rear tyres loose.
        if (!w.front) latCap *= 1 - c.powerSlide * power * slideAmount;
        const alpha = Math.atan2(vLat, Math.abs(vLong) + 0.5);
        const peak = (w.front ? c.slipPeakFront : c.slipPeakRear) * DEG;
        const sNorm = Math.abs(alpha) / peak;
        const want = latCap * slipCurve(sNorm, c.slideGrip);
        fLat = -Math.sign(vLat) * Math.min(want, (Math.abs(vLat) * cancelMass) / dt);
        w.slipAngle = alpha;

        const speedGate = clamp((Math.hypot(vLong, vLat) - 1.5) / 4, 0, 1);
        const latSkid = clamp((sNorm - 1.1) / 1.6, 0, 1.2);
        const longSkid = spinning ? clamp((Math.abs(demand) / fMax - 1) * 1.5, 0.3, 1.2) : 0;
        w.skid = Math.max(latSkid * speedGate, longSkid * clamp(0.35 + speedGate, 0, 1));

        // Visual wheel speed: rolling, plus flare when the driven wheels break loose.
        const rollVel = vLong / wr;
        const flare = spinning ? Math.sign(demand) * clamp((Math.abs(demand) / fMax - 1) * 14, 0, 22) : 0;
        w.spinVel += (rollVel + flare - w.spinVel) * Math.min(1, dt * (spinning ? 8 : 40));
      }
      if (hold > 0) {
        // Parked: cancel gravity along the slope and any creep, like a held brake.
        const g4 = (c.mass * G) / 4;
        const hLong = clamp(g4 * wfy - (vLong * cancelMass) / dt, -fMax, fMax);
        const hLat = clamp(g4 * wsy - (vLat * cancelMass) / dt, -fMax, fMax);
        fLong += (hLong - fLong) * hold;
        fLat += (hLat - fLat) * hold;
      }
      w.spin += w.spinVel * dt;
      w.fLong = fLong;
      w.fLat = fLat;

      // Longitudinal force, applied part-way up to soften squat and dive.
      const hLong = comHeightRelief(w, c.pitchRelief);
      ax = wfx * fLong; ay = wfy * fLong; az = wfz * fLong;
      px = w.cx + ux * hLong; py = w.cy + uy * hLong; pz = w.cz + uz * hLong;
      add();
      // Lateral force, applied part-way up to soften roll.
      const hLat = comHeightRelief(w, c.rollRelief);
      ax = wsx * fLat; ay = wsy * fLat; az = wsz * fLat;
      px = w.cx + ux * hLat; py = w.cy + uy * hLat; pz = w.cz + uz * hLat;
      add();
    }

    // ---- Aero drag ----
    const dragK = c.drag * this.speed;
    Fx -= v.x * dragK;
    Fy -= v.y * dragK * 0.3;
    Fz -= v.z * dragK;

    // ---- Slide catch: a touch of yaw damping when well sideways ----
    if (c.yawDamp > 0 && contacts >= 2) {
      Ty -= av.y * c.yawDamp * slideAmount * (c.mass / 12) * (1.7 * 1.7 + 3.7 * 3.7) * c.inertiaScale[1];
    }

    // Forces (not impulses) so the solver integrates them alongside gravity in its substeps.
    body.resetForces(false);
    body.resetTorques(false);
    body.addForce({ x: Fx, y: Fy, z: Fz }, true);
    body.addTorque({ x: Tx, y: Ty, z: Tz }, true);

    this.flippedFor = uy < 0.35 && this.speed < 3 ? this.flippedFor + dt : 0;
  }
}
