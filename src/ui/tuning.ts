import { CAMERA } from '../camera/chaseCamera';
import { JEEP } from '../vehicle/config';
import type { Vehicle } from '../vehicle/vehicle';

/** Live tuning panel, only loaded with ?tune in the URL. */
export async function openTuning(car: Vehicle) {
  const { default: GUI } = await import('lil-gui');
  const gui = new GUI({ title: 'Jeep tuning', width: 300 });
  const c = car.cfg as unknown as Record<string, number>;
  const remass = () => car.applyMass();

  const body = gui.addFolder('Weight');
  body.add(c, 'mass', 800, 2000, 10).onChange(remass);
  body.add(c, 'comY', -0.6, 0.2, 0.01).onChange(remass);
  body.add(c, 'comZ', -0.4, 0.4, 0.01).onChange(remass);

  const susp = gui.addFolder('Suspension');
  susp.add(c, 'suspFreq', 0.8, 3, 0.05);
  susp.add(c, 'dampBump', 0.1, 1.2, 0.01);
  susp.add(c, 'dampRebound', 0.1, 1.5, 0.01);
  susp.add(c, 'antiRoll', 0, 20000, 100);
  susp.add(c, 'rollRelief', 0, 1, 0.01);
  susp.add(c, 'pitchRelief', 0, 1, 0.01);

  const tyre = gui.addFolder('Tyres');
  tyre.add(c, 'gripFront', 0.5, 1.6, 0.01);
  tyre.add(c, 'gripRear', 0.5, 1.6, 0.01);
  tyre.add(c, 'slipPeakFront', 3, 15, 0.5);
  tyre.add(c, 'slipPeakRear', 3, 15, 0.5);
  tyre.add(c, 'slideGrip', 0.4, 1, 0.01);
  tyre.add(c, 'combinedSlip', 0, 1, 0.01);
  tyre.add(c, 'loadSensitivity', 0, 0.4, 0.01);
  tyre.add(c, 'handbrakeGrip', 0.2, 1, 0.01);

  const drift = gui.addFolder('Slides');
  drift.add(c, 'slideOnset', 4, 20, 0.5);
  drift.add(c, 'powerSlide', 0, 0.8, 0.01);
  drift.add(c, 'caster', 0, 1.5, 0.01);
  drift.add(c, 'driftSteer', 4, 34, 0.5);
  drift.add(c, 'driftStability', 0, 1, 0.01);
  drift.add(c, 'yawDamp', 0, 4, 0.05);
  drift.add(c, 'slideThrottleCut', 0, 0.8, 0.01);

  const power = gui.addFolder('Engine and brakes');
  power.add(c, 'maxTorque', 100, 500, 5);
  power.add(c, 'finalDrive', 2.5, 6, 0.05);
  power.add(c, 'shiftUpRpm', 2500, 4500, 50);
  power.add(c, 'shiftTime', 0, 0.6, 0.01);
  power.add(c, 'engineBrake', 0, 0.6, 0.01);
  power.add(c, 'frontDrive', 0, 1, 0.05);
  power.add(c, 'brakeForce', 4000, 24000, 250);
  power.add(c, 'brakeBias', 0.3, 0.9, 0.01);
  power.add(c, 'drag', 0.5, 4, 0.05);

  const steer = gui.addFolder('Steering');
  steer.add(c, 'steerLock', 20, 45, 0.5);
  steer.add(c, 'steerOverdrive', 0.8, 3, 0.05);
  steer.add(c, 'steerSpeed', 0.5, 8, 0.1);
  steer.add(c, 'steerReturn', 0.5, 12, 0.1);

  const cam = gui.addFolder('Camera');
  const cc = CAMERA as unknown as Record<string, number>;
  cam.add(cc, 'distance', 3, 12, 0.1);
  cam.add(cc, 'height', 1, 6, 0.1);
  cam.add(cc, 'stretch', 0, 6, 0.1);
  cam.add(cc, 'fov', 40, 80, 1);
  cam.add(cc, 'fovBoost', 0, 40, 1);
  cam.add(cc, 'velocityBias', 0, 1, 0.01);
  cam.add(cc, 'swing', 1, 10, 0.1);
  cam.add(cc, 'follow', 2, 20, 0.5);
  cam.add(cc, 'shake', 0, 3, 0.05);

  gui.add(
    {
      copy: () => {
        const diff: Record<string, unknown> = {};
        for (const k of Object.keys(JEEP) as (keyof typeof JEEP)[]) {
          if (JSON.stringify(JEEP[k]) !== JSON.stringify(defaults[k])) diff[k] = JEEP[k];
        }
        const text = JSON.stringify({ jeep: diff, camera: CAMERA }, null, 2);
        void navigator.clipboard?.writeText(text);
        console.log(text);
      },
    },
    'copy',
  ).name('Copy changed values');
  for (const f of gui.folders) f.close();
  drift.open();
}

const defaults = JSON.parse(JSON.stringify(JEEP)) as typeof JEEP;
