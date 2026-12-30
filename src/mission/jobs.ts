import type { RoadGraph, Route } from '../world/routing';
import { siteWorld, type Site } from '../world/sites';
import { Cargo, PayasamRun, RULES, type CargoTune, type Ending, type Line, type MissionHost, type Motion, type Phase, type Result } from './payasamRun';

/**
 * The jobs a driver can take, and the plain delivery that most of them are.
 *
 * Everything here is data and state machines: no DOM, no rendering, so a test
 * can play any job start to finish. Every person and business is invented;
 * roads and public landmarks keep their real names. No job goes to a place of
 * worship.
 */

/** What the game needs from any job, whoever wrote it. */
export interface Job {
  readonly info: { id: string; title: string; cargoLabel: string; loadWord: string };
  readonly cargo: Cargo;
  phase: Phase;
  clock: number;
  /** Time allowance multiplier (the relaxed-timers setting). */
  relax: number;
  result: Result | null;
  readonly active: boolean;
  readonly carrying: boolean;
  readonly timeLeft: number;
  readonly holdProgress: number;
  readonly pickupPoint: { x: number; z: number };
  readonly dropPoint: { x: number; z: number };
  start(fromPickup?: boolean): void;
  clear(): void;
  update(dt: number, m: Motion): void;
}

/** A stop: a landmark's gate, or a point on a road with the building it serves. */
export type Stop = { label: string } & ({ site: string } | { x: number; z: number; sideX?: number; sideZ?: number });

export interface JobDef {
  id: string;
  title: string;
  /** Who is asking, and one line for the job board. */
  giver: string;
  blurb: string;
  /** Reputation stars needed before the job is offered. */
  needs: number;
  pickup: Stop;
  drop: Stop;
  timeLimit: number;
  tooLate: number;
  fare: number;
  cargo: { label: string; loadWord: string; great: number; enough: number; tune: CargoTune };
  setting?: { hour: number; weather: 'clear' | 'mist' | 'rain' };
  lines: { offer: Line[]; loaded: Line[]; midway?: Line[] };
  words: { toPickup: string; stopPickup: string; loading: string; deliver: string; stopDrop: string; unloading: string };
  endings: Record<Ending, [string, string]>;
}

/** The first job is its own class; it is listed here so the board and the save know it. */
export const PAYASAM = { id: 'payasam', title: 'The Payasam Run', giver: 'Ammini chechi', blurb: 'Three open urulis of payasam to a wedding lunch. Brake early, turn softly.', needs: 0 };

export const DELIVERIES: JobDef[] = [
  {
    id: 'matchday',
    title: 'Match Day',
    giver: 'Coach Basheer',
    blurb: "The visiting team's kit and the cup, from the KSRTC station to the stadium before kick-off. Short, and against the clock.",
    needs: 1,
    pickup: { site: 'ksrtc', label: 'KSRTC Bus Station' },
    drop: { site: 'stadium', label: 'Municipal Stadium' },
    timeLimit: 238,
    tooLate: 60,
    fare: 450,
    cargo: { label: 'Kit', loadWord: 'Kit and cup in one piece', great: 82, enough: 35, tune: { rim: 0.9, rate: 55, joltAt: 1.0, joltRate: 10 } },
    lines: {
      offer: [
        { who: 'Coach Basheer', phone: true, text: "Is that the jeep everybody is talking about? Basheer here, I look after the town's football side.", seconds: 5 },
        { who: 'Coach Basheer', phone: true, text: "The Kalpetta boys' bus has broken down on the way. They came on by KSRTC, but their kit bags and the cup are sitting at the bus station.", seconds: 7 },
        { who: 'Coach Basheer', phone: true, text: 'Come to the KSRTC Bus Station. Kick-off will not wait.', seconds: 4 },
      ],
      loaded: [
        { who: 'Coach Basheer', text: 'Bags in, cup on top. It has been dropped before, it will forgive you. The referee will not.', seconds: 5.5 },
        { who: 'Coach Basheer', text: 'Municipal Stadium. The crowd is already in. Go!', seconds: 3.5 },
      ],
      midway: [{ who: 'Coach Basheer', phone: true, text: 'I can hear the whistle being tested. Where are you?', seconds: 4 }],
    },
    words: { toPickup: 'Drive to the KSRTC Bus Station', stopPickup: 'Stop at the KSRTC Bus Station', loading: 'Hold still: loading the kit', deliver: 'Get the kit to the Municipal Stadium', stopDrop: 'Stop at the stadium gate', unloading: 'Hold still: unloading' },
    endings: {
      great: ['Kick-off, on time', 'Eleven players pull on their own boots with a minute to spare, and the cup goes on its table without a new dent. The home crowd cheers the jeep louder than the visitors.'],
      enough: ['Kick-off, more or less', 'The match starts a little behind and the cup has one more story to tell. Coach Basheer counts the bags twice, pays the fare, and waves you into the stand to watch.'],
      spilled: ['The kit went walkabout', 'Somewhere between the bus station and the ground the bags left the jeep. Two boys on a cycle bring most of it back by half time. Basheer says to tie it down next time.'],
      late: ['Played in borrowed boots', 'The visitors kicked off in whatever boots the town could lend them, and lost cheerfully. Basheer says there is a return match next month, if you want another go.'],
    },
  },
  {
    id: 'eggs',
    title: 'Eggs Before Breakfast',
    giver: 'Thankachan',
    blurb: 'Thirty trays of eggs from a farm on Kakkarikkal Road to a bakery in town, at dawn. Corners are fine. Bumps are not.',
    needs: 3,
    pickup: { x: 2040, z: -350, label: "Thankachan's farm" },
    drop: { x: -120, z: -72, label: 'Nila Bakery' },
    timeLimit: 465,
    tooLate: 90,
    fare: 700,
    cargo: { label: 'Eggs', loadWord: 'Eggs unbroken', great: 78, enough: 45, tune: { rim: 0.95, rate: 30, joltAt: 0.15, joltRate: 60 } },
    setting: { hour: 6.3, weather: 'mist' },
    lines: {
      offer: [
        { who: 'Thankachan', phone: true, text: 'Good morning! Thankachan, from the poultry farm out on Kakkarikkal Road. Ammini says you are careful.', seconds: 5.5 },
        { who: 'Thankachan', phone: true, text: 'Thirty trays of eggs have to be at Nila Bakery before they light the ovens. My boy has the tempo and he is not answering.', seconds: 6.5 },
        { who: 'Thankachan', phone: true, text: 'Come out to the farm. It is the long road east; follow your map.', seconds: 4.5 },
      ],
      loaded: [
        { who: 'Thankachan', text: 'Thirty trays, tied with coir. They do not mind a corner. They mind a pothole very much.', seconds: 5.5 },
        { who: 'Thankachan', text: 'Slow over the rough bits, quick on the smooth. Nila Bakery, by the bus stand road.', seconds: 5 },
      ],
      midway: [{ who: 'Thankachan', phone: true, text: 'The bakery rang. The dough is rising and they are asking where the eggs are.', seconds: 4.5 }],
    },
    words: { toPickup: "Drive out to Thankachan's farm", stopPickup: 'Stop at the farm gate', loading: 'Hold still: loading the trays', deliver: 'Take the eggs to Nila Bakery', stopDrop: 'Stop at Nila Bakery', unloading: 'Hold still: unloading' },
    endings: {
      great: ['Still in their shells', 'The baker lifts the first tray, turns it to the light, and finds nothing to complain about, which annoys him. The egg puffs are in the window by seven and a bag of them is on your seat.'],
      enough: ['Enough for the puffs', "Some trays have become one large omelette. The baker does his sums, says the puffs will get made and the cakes can wait, and Thankachan's boy is sent to wash your jeep."],
      spilled: ['Scrambled', 'What arrives at the bakery is mostly shell. The baker makes omelettes for the whole street out of what can be saved, and Thankachan says his hens will lay again tomorrow.'],
      late: ['The ovens went cold', 'The bakery opened with yesterday\'s bread and an apology on the door. Thankachan sells the eggs at the market instead and tells you the road is long, he knows.'],
    },
  },
  {
    id: 'lastbus',
    title: 'The Last Bus',
    giver: 'Sister Lissy',
    blurb: 'A nurse who missed the last bus home after a double shift. Night, rain, and a passenger who would like to sleep.',
    needs: 5,
    pickup: { site: 'bus-stand', label: 'Town Bus Stand' },
    drop: { x: -704, z: -1688, label: "Sister Lissy's house" },
    timeLimit: 360,
    tooLate: 120,
    fare: 500,
    cargo: { label: 'Comfort', loadWord: 'Comfort of the ride', great: 80, enough: 45, tune: { rim: 0.66, rate: 34, joltAt: 0.8, joltRate: 10 } },
    setting: { hour: 21.4, weather: 'rain' },
    lines: {
      offer: [
        { who: 'Sister Lissy', phone: true, text: 'Hello, is this the jeep? This is Lissy, I am a nurse. Double shift, and the last bus left the stand without me.', seconds: 6 },
        { who: 'Sister Lissy', phone: true, text: 'It is raining and there is not an auto to be had. I am under the shelter at the Town Bus Stand. Could you come?', seconds: 6 },
      ],
      loaded: [
        { who: 'Sister Lissy', text: 'Thank you, thank you. Up the Pulpally road, I will show you. Go gently, the road is wet and I have been on my feet since six.', seconds: 6.5 },
        { who: 'Sister Lissy', text: 'If I fall asleep, that is a compliment.', seconds: 3.5 },
      ],
      midway: [{ who: 'Sister Lissy', text: 'Mmm. Are we past the bus station already? Not far now.', seconds: 4.5 }],
    },
    words: { toPickup: 'Drive to the Town Bus Stand', stopPickup: 'Stop at the Town Bus Stand', loading: 'Hold still: Sister Lissy is getting in', deliver: 'Take Sister Lissy home', stopDrop: "Stop at Sister Lissy's gate", unloading: 'Hold still: she is getting down' },
    endings: {
      great: ['Asleep before the bus station', 'You have to wake her at her own gate. She says it was the best sleep she has had this week, pays the fare, and promises the whole ward will hear about the jeep.'],
      enough: ['Home, and dry', 'She held the grab rail for most of the way, but she is home and dry and off her feet. She pays the fare and says, kindly, that the rain makes everybody drive like that.'],
      spilled: ['She walked the last stretch', 'Halfway up the hill Sister Lissy asks, very politely, to be let down, and walks the rest under her umbrella. She will tell you which corners did it, if you ask.'],
      late: ['Long after midnight', 'She was asleep on her feet by the time she reached her gate, and she is on shift again at six. She thanks you anyway. Nurses do.'],
    },
  },
];

/** Every job in the order it is offered. */
export const CATALOGUE: { id: string; title: string; giver: string; blurb: string; needs: number }[] = [PAYASAM, ...DELIVERIES];

/** The point on the road where the jeep stops for a stop, on the side of the place it serves. */
export function resolveStop(graph: RoadGraph, sites: Site[], stop: Stop): { x: number; z: number } {
  let x: number, z: number, sideX: number | undefined, sideZ: number | undefined;
  if ('site' in stop) {
    const s = sites.find((k) => k.id === stop.site);
    if (!s) throw new Error(`No landmark called ${stop.site}`);
    [x, z] = siteWorld(s, 0, -s.d / 2 - 3);
    [sideX, sideZ] = [s.x, s.z];
  } else ({ x, z, sideX, sideZ } = stop);
  const hit = graph.roads.nearest(x, z, 120);
  if (!hit) throw new Error(`No road near ${stop.label}`);
  if (sideX === undefined || sideZ === undefined) return { x: hit.x - hit.dz * hit.seg.halfWidth * 0.5, z: hit.z + hit.dx * hit.seg.halfWidth * 0.5 };
  const d = Math.hypot(sideX - hit.x, sideZ - hit.z) || 1, off = hit.seg.halfWidth * 0.5;
  return { x: hit.x + ((sideX - hit.x) / d) * off, z: hit.z + ((sideZ - hit.z) / d) * off };
}

/** Pick something up, carry it carefully, set it down in time. */
export class Delivery implements Job {
  phase: Phase = 'idle';
  readonly info: Job['info'];
  readonly cargo: Cargo;
  clock = 0;
  relax = 1;
  result: Result | null = null;
  private hold = 0;
  private replan = 0;
  private route: Route | null = null;
  private fullLength = 0;
  private midwaySaid = false;
  private readonly pickup: { x: number; z: number };
  private readonly drop: { x: number; z: number };

  constructor(readonly def: JobDef, private readonly graph: RoadGraph, sites: Site[], private readonly host: MissionHost) {
    this.info = { id: def.id, title: def.title, cargoLabel: def.cargo.label, loadWord: def.cargo.loadWord };
    this.cargo = new Cargo(def.cargo.tune);
    this.pickup = resolveStop(graph, sites, def.pickup);
    this.drop = resolveStop(graph, sites, def.drop);
  }

  get active() {
    return this.phase !== 'idle' && this.phase !== 'done';
  }
  get carrying() {
    return this.phase === 'deliver' || this.phase === 'unloading';
  }
  get timeLeft() {
    return this.def.timeLimit * this.relax - this.clock;
  }
  get holdProgress() {
    return this.phase === 'loading' || this.phase === 'unloading' ? Math.min(1, this.hold / RULES.loadSeconds) : 0;
  }
  get pickupPoint() {
    return this.pickup;
  }
  get dropPoint() {
    return this.drop;
  }

  start(fromPickup = false) {
    this.clear();
    this.host.setting?.(this.def.setting ?? null);
    if (fromPickup) {
      this.loaded();
      return;
    }
    this.phase = 'toPickup';
    this.host.say(this.def.lines.offer);
    this.host.objective(this.def.words.toPickup);
    this.host.target({ ...this.pickup, label: this.def.pickup.label });
    this.replan = 0;
  }

  clear() {
    const was = this.phase;
    this.phase = 'idle';
    this.result = null;
    this.clock = 0;
    this.hold = 0;
    this.route = null;
    this.fullLength = 0;
    this.midwaySaid = false;
    this.cargo.reset();
    this.host.target(null);
    this.host.route(null);
    this.host.objective('');
    if (was !== 'idle') this.host.setting?.(null);
  }

  update(dt: number, m: Motion) {
    if (!this.active) return;
    const speed = Math.hypot(m.vx, m.vz);
    const goal = this.phase === 'toPickup' || this.phase === 'loading' ? this.pickup : this.drop;
    const near = Math.hypot(m.x - goal.x, m.z - goal.z) < RULES.stopRadius;
    if (this.carrying) {
      this.clock += dt;
      this.cargo.update(dt, m);
    }
    this.replan -= dt;
    if (this.replan <= 0) {
      this.replan = 1.2;
      this.route = this.graph.route(m.x, m.z, goal.x, goal.z);
      this.host.route(this.route);
      if (this.phase === 'deliver' && this.route) {
        if (!this.fullLength) this.fullLength = this.route.length;
        if (!this.midwaySaid && this.def.lines.midway && this.route.length < this.fullLength * 0.5) {
          this.midwaySaid = true;
          this.host.say(this.def.lines.midway);
        }
      }
    }
    const w = this.def.words;
    switch (this.phase) {
      case 'toPickup':
        if (near && speed < RULES.stopSpeed) {
          this.phase = 'loading';
          this.hold = 0;
          this.host.objective(w.loading);
        }
        break;
      case 'loading':
        if (!near || speed > RULES.stopSpeed * 1.5) {
          this.phase = 'toPickup';
          this.host.objective(w.stopPickup);
        } else if ((this.hold += dt) >= RULES.loadSeconds) this.loaded();
        break;
      case 'deliver':
        if (this.cargo.level <= 0) this.finish('spilled');
        else if (-this.timeLeft > this.def.tooLate) this.finish('late');
        else if (near && speed < RULES.stopSpeed) {
          this.phase = 'unloading';
          this.hold = 0;
          this.host.objective(w.unloading);
        }
        break;
      case 'unloading':
        if (!near || speed > RULES.stopSpeed * 1.5) {
          this.phase = 'deliver';
          this.host.objective(w.stopDrop);
        } else if ((this.hold += dt) >= RULES.loadSeconds) {
          const late = Math.max(0, -this.timeLeft), c = this.def.cargo;
          this.finish(late === 0 && this.cargo.level >= c.great ? 'great' : this.cargo.level >= c.enough ? 'enough' : 'spilled');
        }
        break;
    }
  }

  private loaded() {
    this.phase = 'deliver';
    this.clock = 0;
    this.cargo.reset();
    this.replan = 0;
    this.fullLength = 0;
    this.midwaySaid = false;
    this.host.say(this.def.lines.loaded);
    this.host.objective(this.def.words.deliver);
    this.host.target({ ...this.drop, label: this.def.drop.label });
  }

  private finish(ending: Ending) {
    const cargo = Math.round(this.cargo.level), late = Math.max(0, -this.timeLeft), c = this.def.cargo;
    const delivered = ending === 'great' || ending === 'enough';
    const fare = delivered ? this.def.fare : 0;
    const tip = ending === 'great' ? Math.min(400, Math.round((150 + Math.max(0, this.timeLeft) * 2) / 10) * 10) : ending === 'enough' ? Math.round(cargo / 20) * 10 : 0;
    const [title, story] = this.def.endings[ending];
    this.result = {
      jobId: this.def.id, jobTitle: this.def.title, cargoLabel: c.loadWord,
      ending, title, story, cargo, seconds: this.clock, late, fare, tip,
      stars: ending === 'great' ? 3 : ending === 'enough' ? (late === 0 && cargo >= (c.great + c.enough) / 2 ? 2 : 1) : 0,
    };
    this.phase = 'done';
    this.host.target(null);
    this.host.route(null);
    this.host.objective('');
    this.host.setting?.(null);
    this.host.finished(this.result);
  }
}

/** Build every job against the real road graph and landmarks. */
export function buildJobs(graph: RoadGraph, sites: Site[], host: MissionHost): Job[] {
  return [new PayasamRun(graph, host), ...DELIVERIES.map((d) => new Delivery(d, graph, sites, host))];
}
