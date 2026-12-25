/**
 * Headless handling rig: the real Vehicle class on a flat Rapier plane, driven
 * by scripted inputs. Used by the tests and by `npm run telemetry`.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { JEEP, SURFACES, type SurfaceInfo, type VehicleConfig } from '../src/vehicle/config';
import { Vehicle, type DriveInput } from '../src/vehicle/vehicle';

export const DT = 1 / 120;
let ready: Promise<void> | null = null;

export interface Rig {
  world: RAPIER.World;
  car: Vehicle;
  t: number;
  /** Run for `seconds`, asking `drive` for input every tick. Return false from `drive` to stop early. */
  run(seconds: number, drive: (rig: Rig) => Partial<DriveInput> | false | void): void;
  kmh(): number;
}

export async function makeRig(cfg: Partial<VehicleConfig> = {}, surface: SurfaceInfo = SURFACES.asphalt): Promise<Rig> {
  ready ??= RAPIER.init();
  await ready;
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 1, 5000).setTranslation(0, -1, 0).setFriction(0.6));
  const car = new Vehicle(RAPIER, world, { ...JEEP, ...cfg });
  car.setSurfaceQuery(() => surface);
  car.place(0, 0, 0, 0);
  const rig: Rig = {
    world,
    car,
    t: 0,
    run(seconds, drive) {
      const n = Math.round(seconds / DT);
      for (let i = 0; i < n; i++) {
        const d = drive(rig);
        if (d === false) return;
        car.step({ throttle: 0, brake: 0, steer: 0, handbrake: false, ...(d || {}) }, DT);
        world.step();
        rig.t += DT;
      }
    },
    kmh: () => car.forwardSpeed * 3.6,
  };
  rig.run(1.5, () => ({}));
  rig.t = 0;
  return rig;
}

export interface Report {
  restSpeed: number;
  restHeightError: number;
  t0to60: number;
  t0to100: number;
  topSpeedKmh: number;
  brake80m: number;
  brakeG: number;
  skidpadG: number;
  skidpadSlipDeg: number;
  handbrakeYawDeg: number;
  handbrakeExitKmh: number;
  handbrakePeakSlipDeg: number;
  handbrakeRecoverS: number;
  powerSlidePeakSlipDeg: number;
  powerSlideSpun: boolean;
  slalomMinUp: number;
  slalomPeakRollDeg: number;
  jTurnMinUp: number;
  liftOffPeakSlipDeg: number;
  offroadTopKmh: number;
  reverseKmh: number;
}

const deg = (r: number) => (r * 180) / Math.PI;

export async function measure(cfg: Partial<VehicleConfig> = {}): Promise<Report> {
  const r = {} as Report;

  // Rest.
  {
    const rig = await makeRig(cfg);
    rig.run(2, () => ({}));
    r.restSpeed = rig.car.speed;
    r.restHeightError = rig.car.body.translation().y - rig.car.restHeight();
  }

  // Acceleration and top speed.
  {
    const rig = await makeRig(cfg);
    r.t0to60 = r.t0to100 = NaN;
    rig.run(45, () => {
      if (isNaN(r.t0to60) && rig.kmh() >= 60) r.t0to60 = rig.t;
      if (isNaN(r.t0to100) && rig.kmh() >= 100) r.t0to100 = rig.t;
      return { throttle: 1 };
    });
    r.topSpeedKmh = rig.kmh();
  }

  // Braking from 80 km/h.
  {
    const rig = await makeRig(cfg);
    rig.run(30, () => (rig.kmh() < 80 ? { throttle: 1 } : false));
    const z0 = rig.car.body.translation().z;
    const t0 = rig.t;
    const v0 = rig.car.speed;
    rig.run(10, () => (rig.car.speed > 0.2 ? { brake: 1 } : false));
    r.brake80m = Math.abs(rig.car.body.translation().z - z0);
    r.brakeG = v0 / (rig.t - t0) / 9.81;
  }

  // Skid pad: full steer, hold ~50 km/h, measure lateral g over the last seconds.
  {
    const rig = await makeRig(cfg);
    rig.run(30, () => (rig.kmh() < 50 ? { throttle: 1 } : false));
    let gSum = 0, slipSum = 0, n = 0;
    const t0 = rig.t;
    rig.run(10, () => {
      if (rig.t - t0 > 5) {
        gSum += Math.abs(rig.car.speed * rig.car.body.angvel().y) / 9.81;
        slipSum += Math.abs(rig.car.bodySlip);
        n++;
      }
      return { steer: 1, throttle: rig.kmh() < 50 ? 0.7 : 0.15 };
    });
    r.skidpadG = gSum / n;
    r.skidpadSlipDeg = deg(slipSum / n);
  }

  // Handbrake turn at 60 km/h: steer + handbrake 0.7 s, then throttle with no steering input.
  {
    const rig = await makeRig(cfg);
    rig.run(30, () => (rig.kmh() < 60 ? { throttle: 1 } : false));
    const h0 = rig.car.heading;
    let yaw = 0, last = h0, peak = 0;
    const t0 = rig.t;
    r.handbrakeRecoverS = NaN;
    rig.run(7, () => {
      const h = rig.car.heading;
      let d = h - last;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      yaw += d;
      last = h;
      const t = rig.t - t0;
      peak = Math.max(peak, Math.abs(rig.car.bodySlip));
      if (t > 1.2 && isNaN(r.handbrakeRecoverS) && Math.abs(rig.car.bodySlip) < 0.07 && Math.abs(rig.car.body.angvel().y) < 0.15) {
        r.handbrakeRecoverS = t;
        r.handbrakeYawDeg = deg(yaw);
        r.handbrakeExitKmh = rig.car.speed * 3.6;
      }
      if (t < 0.25) return { steer: 1 };
      if (t < 0.95) return { steer: 1, handbrake: true };
      return { throttle: 0.6 };
    });
    if (isNaN(r.handbrakeRecoverS)) {
      r.handbrakeYawDeg = deg(yaw);
      r.handbrakeExitKmh = rig.car.speed * 3.6;
    }
    r.handbrakePeakSlipDeg = deg(peak);
  }

  // Power slide: steady corner at 40 km/h then full throttle for 2.5 s.
  {
    const rig = await makeRig(cfg);
    rig.run(30, () => (rig.kmh() < 40 ? { throttle: 1 } : false));
    rig.run(2.5, () => ({ steer: 0.8, throttle: 0.3 }));
    let peak = 0, yaw = 0;
    rig.run(2.5, () => {
      peak = Math.max(peak, Math.abs(rig.car.bodySlip));
      yaw += Math.abs(rig.car.body.angvel().y) * DT;
      return { steer: 0.8, throttle: 1 };
    });
    r.powerSlidePeakSlipDeg = deg(peak);
    r.powerSlideSpun = peak > 1.2 || rig.car.forwardSpeed < 0;
  }

  // Lift-off: corner at 70 km/h near the limit, then drop the throttle.
  {
    const rig = await makeRig(cfg);
    rig.run(30, () => (rig.kmh() < 70 ? { throttle: 1 } : false));
    rig.run(1.5, () => ({ steer: 0.7, throttle: 0.6 }));
    let peak = 0;
    rig.run(2, () => {
      peak = Math.max(peak, Math.abs(rig.car.bodySlip));
      return { steer: 0.7 };
    });
    r.liftOffPeakSlipDeg = deg(peak);
  }

  // Slalom at 70 km/h, full left-right every 0.9 s.
  {
    const rig = await makeRig(cfg);
    rig.run(30, () => (rig.kmh() < 70 ? { throttle: 1 } : false));
    let minUp = 1, roll = 0;
    const t0 = rig.t;
    rig.run(9, () => {
      minUp = Math.min(minUp, rig.car.uy);
      roll = Math.max(roll, Math.abs(Math.asin(rig.car.ry)));
      return { steer: Math.floor((rig.t - t0) / 0.9) % 2 ? 1 : -1, throttle: 0.6 };
    });
    r.slalomMinUp = minUp;
    r.slalomPeakRollDeg = deg(roll);
  }

  // J-turn: flat out, then full lock and hold.
  {
    const rig = await makeRig(cfg);
    rig.run(40, () => (rig.kmh() < 100 && rig.t < 35 ? { throttle: 1 } : false));
    let minUp = 1;
    rig.run(5, () => {
      minUp = Math.min(minUp, rig.car.uy);
      return { steer: 1, throttle: 1 };
    });
    r.jTurnMinUp = minUp;
  }

  // Off-road top speed.
  {
    const rig = await makeRig(cfg, SURFACES.ground);
    rig.run(30, () => ({ throttle: 1 }));
    r.offroadTopKmh = rig.kmh();
  }

  // Reverse.
  {
    const rig = await makeRig(cfg);
    rig.run(4, () => ({ brake: 1 }));
    r.reverseKmh = rig.kmh();
  }
  return r;
}
