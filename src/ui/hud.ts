import type { Input } from '../input/input';
import type { Vehicle } from '../vehicle/vehicle';
import type { RoadNetwork } from '../world/roads';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const HINTS = {
  keyboard: '<b>W</b> <b>A</b> <b>S</b> <b>D</b> drive &nbsp; <b>Space</b> handbrake &nbsp; <b>R</b> reset &nbsp; <b>C</b> camera<br />Try it: turn in, tap <b>Space</b>, then hold the steering and the throttle.',
  gamepad: '<b>RT</b> go &nbsp; <b>LT</b> brake &nbsp; <b>A</b> handbrake &nbsp; <b>Y</b> reset &nbsp; <b>X</b> camera<br />Try it: turn in, tap <b>A</b>, then hold the steering and the throttle.',
  touch: '',
};

export class Hud {
  private readonly speed = $('speed');
  private readonly gear = $('gear');
  private readonly rpm = $('rpm');
  private readonly road = $('road');
  private readonly alt = $('alt');
  private lastAlt = -1;
  /** Real elevation of game height 0, metres above sea level. */
  datum = 0;
  /** Name of the landmark at a point, if one is close: it takes the road's place on the banner. */
  place?: (x: number, z: number) => string;
  private readonly drift = $('drift');
  private readonly toastEl = $('toast');
  private readonly hint = $('hint');
  private lastSpeed = -1;
  private lastGear = '';
  private lastRoad = '';
  private lastDevice = '';
  private roadTimer = 0;
  private toastTimer = 0;
  private driftMetres = 0;
  private driftHold = 0;
  private bestDrift = 0;
  private driven = 0;

  constructor(private readonly car: Vehicle, private readonly roads: RoadNetwork, private readonly input: Input) {}

  show() {
    $('hud').hidden = false;
  }

  toast(text: string, seconds = 2.5) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('on');
    this.toastTimer = seconds;
  }

  update(dt: number) {
    const car = this.car;
    const kmh = Math.round(Math.abs(car.forwardSpeed) * 3.6);
    if (kmh !== this.lastSpeed) this.speed.textContent = String((this.lastSpeed = kmh));
    const gear = car.gear < 0 ? 'R' : String(car.gear);
    if (gear !== this.lastGear) this.gear.textContent = this.lastGear = gear;
    this.rpm.style.transform = `scaleX(${Math.min(1, car.rpm / (car.cfg.redlineRpm + 200)).toFixed(3)})`;

    // Road name, a few times a second.
    this.roadTimer -= dt;
    if (this.roadTimer <= 0) {
      this.roadTimer = 0.3;
      const p = car.body.translation();
      const hit = this.roads.nearest(p.x, p.z, 14);
      const name = this.place?.(p.x, p.z) || (hit?.seg.name ?? '');
      if (name !== this.lastRoad) this.road.textContent = this.lastRoad = name;
      const alt = Math.round(p.y + this.datum);
      if (alt !== this.lastAlt) this.alt.textContent = `${(this.lastAlt = alt)} m`;
    }

    // Drift counter: distance covered properly sideways.
    const sliding = Math.abs(car.bodySlip) > 0.21 && car.speed > 7 && !car.airborne && car.forwardSpeed > 0;
    if (sliding) {
      this.driftMetres += car.speed * dt;
      this.driftHold = 1.4;
    } else if (this.driftHold > 0) {
      this.driftHold -= dt;
      if (this.driftHold <= 0) {
        this.bestDrift = Math.max(this.bestDrift, this.driftMetres);
        this.driftMetres = 0;
      }
    }
    const showDrift = this.driftMetres > 8;
    this.drift.classList.toggle('on', showDrift);
    if (showDrift) {
      const best = this.driftMetres > this.bestDrift && this.bestDrift > 0 ? ' best' : '';
      this.drift.innerHTML = `Drift ${Math.round(this.driftMetres)} m<small>${best}</small>`;
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('on');
    }

    // Control hints fade once the player has clearly got going.
    if (this.input.device !== this.lastDevice) {
      this.lastDevice = this.input.device;
      this.hint.innerHTML = HINTS[this.input.device];
      document.body.classList.toggle('touch', this.input.device === 'touch');
      $('touch').hidden = this.input.device !== 'touch';
    }
    this.driven += car.speed * dt;
    if (this.driven > 900) this.hint.classList.add('fade');
  }
}
