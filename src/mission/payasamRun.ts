import type { RoadGraph, Route } from '../world/routing';

/**
 * "The Payasam Run": the first job. A plain state machine: it knows about the
 * road graph and the jeep's motion, and tells its host what to show. No DOM,
 * no rendering, so a test can play it start to finish.
 *
 * Every person and business in it is invented.
 */

export const PLACES = {
  /** Ammini Stores, on Sarvajana School - Kaipancheri Road. */
  pickup: { x: 353, z: 278, shopX: 368, shopZ: 277, label: 'Ammini Stores' },
  /** The wedding hall near the top of Kuppady Road. */
  hall: { x: 137, z: -1918, shopX: 108, shopZ: -1923, label: 'Souparnika Hall' },
  /** Where the tree comes down across Kuppady Road. */
  tree: { x: 64, z: -802 },
  /** How far before the tree (along the route) the phone rings. */
  callAhead: 430,
} as const;

export const RULES = {
  /** Seconds from loading up to the lunch being served. */
  timeLimit: 510,
  /** Past this many seconds late there is no lunch left to save. */
  tooLate: 90,
  /** Stop this close to a marker, this slowly, to load or unload. */
  stopRadius: 11,
  stopSpeed: 1.2,
  loadSeconds: 2.6,
  /** Payasam left (0..100) for each ending. */
  greatCargo: 80,
  enoughCargo: 40,
  fare: 600,
} as const;

export type Phase = 'idle' | 'toPickup' | 'loading' | 'deliver' | 'unloading' | 'done';
export type Ending = 'great' | 'enough' | 'spilled' | 'late';

export interface Line { who: string; text: string; seconds: number; phone?: boolean }
export interface Result {
  ending: Ending;
  title: string;
  story: string;
  /** Which job this was, and what its load is called on the result card. */
  jobId: string;
  jobTitle: string;
  cargoLabel: string;
  cargo: number;
  seconds: number;
  late: number;
  fare: number;
  tip: number;
  stars: number;
}
export interface Motion { x: number; z: number; vx: number; vy: number; vz: number }

export interface MissionHost {
  say(lines: Line[]): void;
  objective(text: string): void;
  /** Where to go next (null: nowhere). */
  target(t: { x: number; z: number; label: string } | null): void;
  route(r: Route | null): void;
  /** The tree comes down / is cleared away. `angle` is the road's direction there. */
  tree(t: { x: number; z: number; dx: number; dz: number; halfWidth: number } | null): void;
  finished(r: Result): void;
  /** A job that happens at a set hour, in set weather (null: back to how it was). */
  setting?(s: { hour: number; weather: 'clear' | 'mist' | 'rain' } | null): void;
}

/** How a load behaves. Unset values fall back to the payasam's. */
export interface CargoTune { rim?: number; rate?: number; joltAt?: number; joltRate?: number }

const G = 9.81;

/** Open pots of liquid in the back: a damped slosh driven by the jeep's acceleration. */
export class Cargo {
  /** Percent left. */
  level = 100;
  /** Slosh displacement in g, world x and z. Its length against `rim` is what spills. */
  sx = 0; sz = 0;
  private svx = 0; private svz = 0;
  private pvx = 0; private pvy = 0; private pvz = 0;
  private fvx = 0; private fvy = 0; private fvz = 0;
  private primed = false;
  /** Largest planar acceleration seen, g (for tuning). */
  peak = 0;
  lostToSlosh = 0;
  lostToBumps = 0;
  /** 1 the moment a bump costs something, fading over half a second: for the display and the sound. */
  hit = 0;
  /** Slosh below this (in g) stays in the pot. */
  static rim = 0.7;
  /** Percent lost per second, per g-squared over the rim. */
  static rate = 60;

  constructor(private readonly tune: CargoTune = {}) {}
  private get rim() {
    return this.tune.rim ?? Cargo.rim;
  }

  reset() {
    this.level = 100;
    this.sx = this.sz = this.svx = this.svz = 0;
    this.hit = 0;
    this.primed = false;
  }

  /** 0..1+: how close the payasam is to the rim. Over 1 it is spilling. */
  get slosh() {
    return Math.hypot(this.sx, this.sz) / this.rim;
  }

  /** How hard the load is being treated: over 1 it is being lost, to a wave or to a bump. */
  get strain() {
    return Math.max(this.slosh, this.hit > 0.25 ? 1 + this.hit * 0.5 : 0);
  }

  update(dt: number, m: Motion) {
    if (!this.primed) {
      this.pvx = this.fvx = m.vx; this.pvy = this.fvy = m.vy; this.pvz = this.fvz = m.vz;
      this.primed = true;
      return;
    }
    // Smooth the velocity first: the suspension's own chatter is not what tips a pot.
    const k = 1 - Math.exp(-dt / 0.12), ky = 1 - Math.exp(-dt / 0.2);
    this.fvx += (m.vx - this.fvx) * k; this.fvy += (m.vy - this.fvy) * ky; this.fvz += (m.vz - this.fvz) * k;
    // Acceleration in g, clamped: a collision is one big slop, not an explosion.
    const clamp = (a: number) => Math.max(-3, Math.min(3, a));
    const ax = clamp((this.fvx - this.pvx) / dt / G), az = clamp((this.fvz - this.pvz) / dt / G), ay = clamp((this.fvy - this.pvy) / dt / G);
    this.pvx = this.fvx; this.pvy = this.fvy; this.pvz = this.fvz;
    this.peak = Math.max(this.peak, Math.hypot(ax, az));
    // A second-order lag: smooth driving settles, sawing at the controls builds a wave.
    const w = 2 * Math.PI * 0.85, damp = 2 * 0.5 * w;
    this.svx += (w * w * (ax - this.sx) - damp * this.svx) * dt;
    this.svz += (w * w * (az - this.sz) - damp * this.svz) * dt;
    this.sx += this.svx * dt;
    this.sz += this.svz * dt;
    const over = Math.hypot(this.sx, this.sz) - this.rim;
    // Quadratic: a lap over the rim costs little, a wave costs a lot.
    const slop = over > 0 ? over * over * (this.tune.rate ?? Cargo.rate) * dt : 0;
    // Bumps and landings throw some straight up and out.
    const joltAt = this.tune.joltAt ?? 1.1;
    const jolt = Math.abs(ay) > joltAt ? (Math.abs(ay) - joltAt) * (this.tune.joltRate ?? 9) * dt : 0;
    this.lostToSlosh += slop;
    this.lostToBumps += jolt;
    this.hit = jolt > 0.02 * dt * 60 ? 1 : this.hit * Math.exp(-dt / 0.5);
    this.level = Math.max(0, this.level - slop - jolt);
  }
}

export class PayasamRun {
  phase: Phase = 'idle';
  readonly info = { id: 'payasam', title: 'The Payasam Run', cargoLabel: 'Payasam', loadWord: 'Payasam delivered' };
  /** Time allowance multiplier (the relaxed-timers setting). */
  relax = 1;
  readonly cargo = new Cargo();
  /** Seconds since the pots were loaded. */
  clock = 0;
  twisted = false;
  result: Result | null = null;
  private hold = 0;
  private replan = 0;
  private route: Route | null = null;
  private treeSeg = -1;
  private readonly pickup: { x: number; z: number };
  private readonly hall: { x: number; z: number };

  constructor(private readonly graph: RoadGraph, private readonly host: MissionHost) {
    // Stop on the shop's side of the road, not on the centre line.
    const side = (p: { x: number; z: number; shopX: number; shopZ: number }) => {
      const hit = graph.roads.nearest(p.x, p.z, 60)!;
      const d = Math.hypot(p.shopX - hit.x, p.shopZ - hit.z) || 1;
      const off = hit.seg.halfWidth * 0.5;
      return { x: hit.x + ((p.shopX - hit.x) / d) * off, z: hit.z + ((p.shopZ - hit.z) / d) * off };
    };
    this.pickup = side(PLACES.pickup);
    this.hall = side(PLACES.hall);
  }

  get active() {
    return this.phase !== 'idle' && this.phase !== 'done';
  }
  /** Seconds left before lunch (negative when late). Only meaningful once loaded. */
  get timeLeft() {
    return RULES.timeLimit * this.relax - this.clock;
  }
  /** 0..1 while loading or unloading. */
  get holdProgress() {
    return this.phase === 'loading' || this.phase === 'unloading' ? Math.min(1, this.hold / RULES.loadSeconds) : 0;
  }
  get carrying() {
    return this.phase === 'deliver' || this.phase === 'unloading';
  }

  /** Where the jeep stops to load, for restarting from the shop. */
  get pickupPoint() {
    return this.pickup;
  }

  get dropPoint() {
    return this.hall;
  }

  /** Take the job. `fromShop`: skip the drive to the shop and start loaded (a retry). */
  start(fromShop = false) {
    this.clear();
    if (fromShop) {
      this.loaded();
      return;
    }
    this.phase = 'toPickup';
    this.host.say([
      { who: 'Ammini chechi', text: "Hello! You're the new jeep driver, alle? Thank God. I need you this minute.", seconds: 4.5 },
      { who: 'Ammini chechi', text: "Kunjappan's catering van died this morning. Three urulis of payasam are sitting in my shop, and the wedding feast at Souparnika Hall is about to begin.", seconds: 7 },
      { who: 'Ammini chechi', text: 'Come to Ammini Stores on Kaipancheri Road. Follow the line on your map.', seconds: 5 },
    ]);
    this.host.objective('Drive to Ammini Stores');
    this.host.target({ ...this.pickup, label: PLACES.pickup.label });
    this.replan = 0;
  }

  /** Abandon the job and put the world back as it was. */
  clear() {
    if (this.treeSeg >= 0) this.graph.block(this.treeSeg, false);
    this.treeSeg = -1;
    this.phase = 'idle';
    this.twisted = false;
    this.result = null;
    this.clock = 0;
    this.hold = 0;
    this.route = null;
    this.cargo.reset();
    this.host.tree(null);
    this.host.target(null);
    this.host.route(null);
    this.host.objective('');
  }

  update(dt: number, m: Motion) {
    if (!this.active) return;
    const speed = Math.hypot(m.vx, m.vz);
    const goal = this.phase === 'toPickup' || this.phase === 'loading' ? this.pickup : this.hall;
    const near = Math.hypot(m.x - goal.x, m.z - goal.z) < RULES.stopRadius;

    if (this.carrying) {
      this.clock += dt;
      this.cargo.update(dt, m);
    }

    // Keep the guide line fresh: from wherever the jeep is now.
    this.replan -= dt;
    if (this.replan <= 0) {
      this.replan = 1.2;
      this.route = this.graph.route(m.x, m.z, goal.x, goal.z);
      this.host.route(this.route);
      if (this.phase === 'deliver' && !this.twisted && this.route) this.checkTwist(m);
    }

    switch (this.phase) {
      case 'toPickup':
        if (near && speed < RULES.stopSpeed) {
          this.phase = 'loading';
          this.hold = 0;
          this.host.objective('Hold still: loading the urulis');
        }
        break;
      case 'loading':
        if (!near || speed > RULES.stopSpeed * 1.5) {
          this.phase = 'toPickup';
          this.host.objective('Stop outside Ammini Stores');
        } else if ((this.hold += dt) >= RULES.loadSeconds) this.loaded();
        break;
      case 'deliver':
        if (this.cargo.level <= 0) this.finish('spilled');
        else if (-this.timeLeft > RULES.tooLate) this.finish('late');
        else if (near && speed < RULES.stopSpeed) {
          this.phase = 'unloading';
          this.hold = 0;
          this.host.objective('Hold still: unloading');
        }
        break;
      case 'unloading':
        if (!near || speed > RULES.stopSpeed * 1.5) {
          this.phase = 'deliver';
          this.host.objective('Stop at Souparnika Hall');
        } else if ((this.hold += dt) >= RULES.loadSeconds) {
          const late = Math.max(0, -this.timeLeft);
          this.finish(late === 0 && this.cargo.level >= RULES.greatCargo ? 'great' : this.cargo.level >= RULES.enoughCargo ? 'enough' : 'spilled');
        }
        break;
    }
  }

  private loaded() {
    this.phase = 'deliver';
    this.clock = 0;
    this.cargo.reset();
    this.replan = 0;
    // The tree is already down; nobody has told us yet.
    const t = PLACES.tree;
    const hit = this.graph.roads.nearest(t.x, t.z, 40)!;
    this.treeSeg = this.graph.indexOf(hit.seg);
    this.host.tree({ x: hit.x, z: hit.z, dx: hit.dx, dz: hit.dz, halfWidth: hit.seg.halfWidth });
    this.host.say([
      { who: 'Ammini chechi', text: 'Three urulis, no lids. Drive as if your grandmother were sitting in the back. Brake early, turn softly.', seconds: 6 },
      { who: 'Ammini chechi', text: 'Souparnika Hall, top of Kuppady Road. They are laying the leaves already. Go, go!', seconds: 4.5 },
    ]);
    this.host.objective('Deliver the payasam to Souparnika Hall');
    this.host.target({ ...this.hall, label: PLACES.hall.label });
  }

  /** The phone rings once the jeep is on its way to the tree and close. */
  private checkTwist(m: Motion) {
    const t = PLACES.tree;
    const direct = Math.hypot(m.x - t.x, m.z - t.z);
    let ring = direct < 150;
    if (!ring && direct < PLACES.callAhead * 1.3 && this.route) {
      // Does the planned route run past the tree, and how far along?
      let along = 0;
      const p = this.route.pts;
      for (let i = 0; i + 3 < p.length && along < PLACES.callAhead; i += 2) {
        if (Math.hypot(p[i] - t.x, p[i + 1] - t.z) < 25) ring = true;
        along += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      }
    }
    if (!ring) return;
    this.twisted = true;
    this.graph.block(this.treeSeg);
    this.replan = 0;
    this.host.say([
      { who: 'Kunjappan', phone: true, text: "Driver! Kunjappan, the caterer. Last night's rain has brought a tree down right across Kuppady Road. Nobody hurt, but nothing is getting past it.", seconds: 7 },
      { who: 'Kunjappan', phone: true, text: 'Take the back lanes round. And hurry, the guests are already sitting down!', seconds: 5 },
    ]);
    this.host.objective('Road blocked: find a way round to Souparnika Hall');
  }

  private finish(ending: Ending) {
    const cargo = Math.round(this.cargo.level), late = Math.max(0, -this.timeLeft);
    const delivered = ending === 'great' || ending === 'enough';
    const fare = delivered ? RULES.fare : 0;
    const tip = ending === 'great' ? Math.min(400, Math.round((150 + Math.max(0, this.timeLeft) * 2) / 10) * 10) : ending === 'enough' ? Math.round(cargo / 20) * 10 : 0;
    const text: Record<Ending, [string, string]> = {
      great: ['Lunch is served', `The urulis come off the jeep still steaming and ${cargo >= 95 ? 'full to the brim' : 'very nearly full'}. Kunjappan ladles the first payasam himself and sends a glass out to the driver. By evening half of Bathery will know your jeep.`],
      enough: late > 0
        ? ['Better late', 'The guests had started on the rice, but nobody leaves a wedding before the payasam. Kunjappan pays the fare, looks at his watch, and says he will call you again. Probably.']
        : ['There was enough, just', 'Kunjappan looks into the urulis, then at the back of your jeep, then at you. He waters it down a little and nobody notices. You get your fare and a bucket to wash out the jeep.'],
      spilled: ['The jeep ate the payasam', 'The back of the jeep is wearing most of the payasam. Ammini chechi sighs, hands you a cloth, and says the first day is always like this. She will find you another job tomorrow.'],
      late: ['Lunch went ahead', 'The wedding lunch finished with bananas instead of payasam. Nobody is angry; the couple laughed about it. Ammini chechi says the road is the road, and to come by tomorrow.'],
    };
    this.result = {
      jobId: this.info.id, jobTitle: this.info.title, cargoLabel: this.info.loadWord,
      ending, title: text[ending][0], story: text[ending][1], cargo, seconds: this.clock, late, fare, tip,
      stars: ending === 'great' ? 3 : ending === 'enough' ? (late === 0 && cargo >= 60 ? 2 : 1) : 0,
    };
    this.phase = 'done';
    if (this.treeSeg >= 0) this.graph.block(this.treeSeg, false);
    this.host.target(null);
    this.host.route(null);
    this.host.objective('');
    this.host.finished(this.result);
  }
}
