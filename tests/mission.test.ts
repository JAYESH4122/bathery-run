import { beforeAll, describe, expect, it } from 'vitest';
import { PEDAL_RAMP } from '../src/input/ramp';
import { setWetness } from '../src/vehicle/config';
import { Cargo, PayasamRun, PLACES, RULES, type Line, type MissionHost, type Result } from '../src/mission/payasamRun';
import { RoadGraph, type Route } from '../src/world/routing';
import { DELIVERIES, Delivery, type Job } from '../src/mission/jobs';
import { DT, makeWorld } from './world';

let w: Awaited<ReturnType<typeof makeWorld>>;
let graph: RoadGraph;
beforeAll(async () => {
  w = await makeWorld();
  graph = new RoadGraph(w.land.roads);
});

describe('routing', () => {
  it('finds a drivable route across town', () => {
    const r = graph.route(-23, 19, PLACES.hall.x, PLACES.hall.z)!;
    expect(r.length).toBeGreaterThan(1500);
    expect(r.length).toBeLessThan(4000);
    // Continuous, and on the road all the way.
    for (let i = 0; i + 3 < r.pts.length; i += 2) expect(Math.hypot(r.pts[i + 2] - r.pts[i], r.pts[i + 3] - r.pts[i + 1])).toBeLessThan(40);
    for (let i = 0; i < r.pts.length; i += 20) expect(w.land.roads.nearest(r.pts[i], r.pts[i + 1], 5)).not.toBeNull();
  });

  it('goes round a blocked road', () => {
    const open = graph.route(-185, -480, PLACES.hall.x, PLACES.hall.z)!;
    const seg = graph.indexOf(w.land.roads.nearest(PLACES.tree.x, PLACES.tree.z, 40)!.seg);
    graph.block(seg);
    const round = graph.route(-185, -480, PLACES.hall.x, PLACES.hall.z)!;
    graph.block(seg, false);
    expect(round.length).toBeGreaterThan(open.length * 1.2);
    expect(round.length).toBeLessThan(open.length * 2.5);
    for (let i = 0; i < round.pts.length; i += 2) expect(Math.hypot(round.pts[i] - PLACES.tree.x, round.pts[i + 1] - PLACES.tree.z)).toBeGreaterThan(20);
  });
});

/** Plays the mission with a scripted driver who follows the guide line. */
export function play(cruiseKmh: number, opts: { rough?: boolean; keys?: boolean; maxSeconds?: number; job?: (host: MissionHost) => Job; fromPickup?: boolean } = {}) {
  const log: string[] = [];
  let route: Route | null = null, result: Result | null = null, treeDown = false;
  const host: MissionHost = {
    say: (lines: Line[]) => log.push(...lines.map((l) => l.who)),
    objective: () => {},
    target: () => {},
    route: (r) => (route = r),
    tree: (t) => (treeDown = !!t),
    finished: (r) => (result = r),
  };
  const mission: Job = opts.job ? opts.job(host) : new PayasamRun(graph, host);
  const start = w.land.roads.nearest(0, 0, 1e6, 6)!;
  if (opts.fromPickup) {
    // As the game does on a retry: outside the pickup, facing the way the line leads.
    const p = mission.pickupPoint, hit = w.land.roads.nearest(p.x, p.z, 60)!, d = mission.dropPoint;
    const r = graph.route(p.x, p.z, d.x, d.z);
    let heading = Math.atan2(hit.dx, -hit.dz);
    if (r && r.pts.length > 3 && (r.pts[2] - r.pts[0]) * hit.dx + (r.pts[3] - r.pts[1]) * hit.dz < 0) heading += Math.PI;
    w.setDown(p.x, p.z, heading);
  } else w.setDown(start.x, start.z, Math.atan2(start.dx, -start.dz));
  w.step(0.5);
  mission.start(opts.fromPickup);
  const car = w.car;
  let t = 0, minUp = 1, sawTree = false, pickedAt = -1;
  let lastLevel = 100, lastInput = 'coasting', keyT = 0, keyB = 0;
  const split: Record<string, number> = { braking: 0, turning: 0, accelerating: 0, coasting: 0 };
  const goalOf = () => (opts.job ? (mission.phase === 'toPickup' || mission.phase === 'loading' ? mission.pickupPoint : mission.dropPoint) : mission.phase === 'toPickup' || mission.phase === 'loading' ? PLACES.pickup : PLACES.hall);
  for (; t < (opts.maxSeconds ?? 900) && mission.active; t += DT) {
    const p = car.body.translation(), v = car.body.linvel();
    mission.update(DT, { x: p.x, z: p.z, vx: v.x, vy: v.y, vz: v.z });
    sawTree ||= treeDown;
    if (pickedAt < 0 && mission.carrying) pickedAt = t;
    const pts = (route as Route | null)?.pts ?? [];
    // Aim at the guide line about 12 m ahead.
    let aim = 0, walked = 0;
    while (aim + 3 < pts.length && walked < 12) {
      walked += Math.hypot(pts[aim + 2] - pts[aim], pts[aim + 3] - pts[aim + 1]);
      aim += 2;
    }
    const g = goalOf();
    const toGoal = Math.hypot(p.x - g.x, p.z - g.z);
    const tx = pts.length > 3 && toGoal > 12 ? pts[aim] : g.x, tz = pts.length > 3 && toGoal > 12 ? pts[aim + 1] : g.z;
    let err = Math.atan2(tx - p.x, -(tz - p.z)) - car.heading;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    const kmh = car.forwardSpeed * 3.6;
    // Look further down the line for bends, and slow for them in good time.
    let bend = 0;
    for (let i = aim, far = 0; i + 5 < pts.length && far < (opts.rough ? 25 : 60); i += 2) {
      const a = Math.atan2(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]), b = Math.atan2(pts[i + 4] - pts[i + 2], pts[i + 5] - pts[i + 3]);
      let d = Math.abs(b - a);
      if (d > Math.PI) d = 2 * Math.PI - d;
      bend += d;
      far += Math.hypot(pts[i + 2] - pts[i], pts[i + 3] - pts[i + 1]);
    }
    let limit = Math.abs(err) > 0.5 || bend > 1.2 ? 16 : Math.abs(err) > 0.2 || bend > 0.6 ? 28 : cruiseKmh;
    // Brake to a stop at the marker.
    if (toGoal < 60) limit = Math.min(limit, Math.max(0, (toGoal - 4) * 0.9));
    const stopping = toGoal < RULES.stopRadius - 3;
    {
      const lvl = mission.cargo.level, d = lastLevel - lvl;
      lastLevel = lvl;
      if (mission.carrying && d > 0 && d < 50) split[lastInput] += d;
      lastInput = stopping || kmh > limit + 9 ? 'braking' : Math.abs(err) > 0.05 && kmh > 20 ? 'turning' : kmh < limit - 2 ? 'accelerating' : 'coasting';
    }
    if (opts.keys) {
      // A keyboard: every control is on or off. Steering is tapped, the pedals are stabbed.
      // The game ramps keyboard pedals (see Input), so model that too.
      const wantT = !stopping && kmh < limit - 2 ? 1 : 0, wantB = stopping || kmh > limit + 9 ? 1 : 0;
      keyT += Math.max(-DT / PEDAL_RAMP.release, Math.min(DT / PEDAL_RAMP.throttle, wantT - keyT));
      keyB += Math.max(-DT / PEDAL_RAMP.release, Math.min(DT / PEDAL_RAMP.brake, wantB - keyB));
      w.step(DT, { steer: Math.abs(err) > 0.05 ? Math.sign(err) : 0, throttle: keyT, brake: keyB });
    } else w.step(DT, {
      steer: Math.max(-1, Math.min(1, err * (opts.rough ? 4 : 2))),
      // The careful driver feeds the throttle in; the rough one stamps on it.
      throttle: stopping ? 0 : opts.rough ? (kmh < limit ? 1 : 0) : Math.max(0, Math.min(0.6, (limit - kmh) * 0.08)),
      brake: stopping ? 0.35 : opts.rough ? (kmh > limit + 5 ? 1 : 0) : Math.max(0, Math.min(0.3, (kmh - limit - 3) * 0.03)),
    });
    minUp = Math.min(minUp, car.uy);
    if (process.env.SPILL_LOG && mission.cargo.slosh > 1 && Math.floor(t * 4) !== Math.floor((t - DT) * 4)) console.log(`   t ${t.toFixed(1)} kmh ${kmh.toFixed(0)} limit ${limit.toFixed(0)} err ${err.toFixed(2)} bend ${bend.toFixed(2)} slosh ${mission.cargo.slosh.toFixed(2)} goal ${toGoal.toFixed(0)}`);
  }
  if (process.env.SWEEP) console.log('   lost while', JSON.stringify(Object.fromEntries(Object.entries(split).map(([k, v]) => [k, +v.toFixed(1)]))));
  mission.clear();
  return { result: result as Result | null, log, t, minUp, sawTree, pickedAt, twisted: log.includes('Kunjappan') };
}

describe('The Payasam Run', () => {
  it('can be finished in time by a careful driver, with the twist on the way', () => {
    const run = play(48);
    expect(run.result).not.toBeNull();
    const r = run.result!;
    console.log(`careful: ${r.ending}, ${r.cargo}% left, ${r.seconds.toFixed(0)} s of ${RULES.timeLimit}, pickup after ${run.pickedAt.toFixed(0)} s`);
    expect(run.sawTree).toBe(true);
    expect(run.twisted).toBe(true);
    expect(run.minUp).toBeGreaterThan(0.8);
    expect(r.ending).toBe('great');
    expect(r.cargo).toBeGreaterThanOrEqual(85);
    // In time, but not with half the clock to spare.
    expect(r.seconds).toBeLessThan(RULES.timeLimit - 20);
    expect(r.seconds).toBeGreaterThan(RULES.timeLimit * 0.55);
    expect(r.stars).toBe(3);
  }, 120_000);

  it('can be won on a keyboard, where every control is on or off', () => {
    const r = play(45, { keys: true }).result!;
    console.log(`keyboard: ${r.ending}, ${r.cargo}% left, ${r.seconds.toFixed(0)} s of ${RULES.timeLimit}`);
    expect(r.ending).toBe('great');
    expect(r.seconds).toBeLessThan(RULES.timeLimit - 20);
  }, 120_000);

  it('costs a keyboard driver who hurries', () => {
    const r = play(55, { keys: true }).result!;
    console.log(`keyboard, hurrying: ${r.ending}, ${r.cargo}% left, ${r.seconds.toFixed(0)} s`);
    expect(r.cargo).toBeLessThan(75);
    expect(r.ending).not.toBe('great');
  }, 120_000);

  it('can still be won in the rain, on a wet road', () => {
    setWetness(1);
    try {
      const smooth = play(48).result!, keys = play(45, { keys: true }).result!;
      console.log(`wet road: smooth ${smooth.ending} ${smooth.cargo}% ${smooth.seconds.toFixed(0)} s; keyboard ${keys.ending} ${keys.cargo}% ${keys.seconds.toFixed(0)} s`);
      expect(smooth.ending).toBe('great');
      expect(['great', 'enough']).toContain(keys.ending);
      expect(keys.cargo).toBeGreaterThan(60);
    } finally {
      setWetness(0);
    }
  }, 240_000);

  it('spills when thrashed', () => {
    const run = play(80, { rough: true });
    const r = run.result!;
    console.log(`rough: ${r.ending}, ${r.cargo}% left, ${r.seconds.toFixed(0)} s`);
    expect(r.cargo).toBeLessThan(75);
    expect(r.ending).not.toBe('great');
  }, 120_000);

  it('is lost by dawdling', () => {
    const run = play(17);
    const r = run.result!;
    console.log(`slow: ${r.ending}, ${r.cargo}% left, ${r.seconds.toFixed(0)} s`);
    expect(['late', 'enough']).toContain(r.ending);
    expect(r.stars).toBeLessThan(3);
  }, 240_000);
});

describe('the other jobs', () => {
  const make = (id: string) => (host: MissionHost) => new Delivery(DELIVERIES.find((d) => d.id === id)!, graph, w.land.sites, host);
  const limit = (id: string) => DELIVERIES.find((d) => d.id === id)!.timeLimit;

  it('Match Day: a brisk driver makes kick-off, a dawdler does not', () => {
    const brisk = play(62, { job: make('matchday'), fromPickup: true }).result!;
    const keys = play(58, { job: make('matchday'), fromPickup: true, keys: true }).result!;
    const slow = play(30, { job: make('matchday'), fromPickup: true }).result!;
    console.log(`match day: brisk ${brisk.ending} ${brisk.cargo}% ${brisk.seconds.toFixed(0)} s of ${limit('matchday')}; keys ${keys.ending} ${keys.cargo}% ${keys.seconds.toFixed(0)} s; slow ${slow.ending} ${slow.seconds.toFixed(0)} s`);
    expect(brisk.ending).toBe('great');
    expect(brisk.seconds).toBeGreaterThan(limit('matchday') * 0.6);
    expect(['great', 'enough']).toContain(keys.ending);
    expect(slow.stars).toBeLessThan(3);
    // Thrashing it is quick, but the kit pays.
    const wild = play(80, { job: make('matchday'), fromPickup: true, rough: true }).result!;
    expect(wild.cargo).toBeLessThan(90);
    expect(wild.stars).toBeLessThan(3);
  }, 360_000);

  it('Eggs Before Breakfast: steady wins, flat out over the bumps breaks eggs', () => {
    const steady = play(50, { job: make('eggs'), fromPickup: true }).result!;
    const keys = play(46, { job: make('eggs'), fromPickup: true, keys: true }).result!;
    const rough = play(85, { job: make('eggs'), fromPickup: true, rough: true }).result!;
    console.log(`eggs: steady ${steady.ending} ${steady.cargo}% ${steady.seconds.toFixed(0)} s of ${limit('eggs')}; keys ${keys.ending} ${keys.cargo}% ${keys.seconds.toFixed(0)} s; rough ${rough.ending} ${rough.cargo}% ${rough.seconds.toFixed(0)} s`);
    expect(steady.ending).toBe('great');
    expect(steady.seconds).toBeGreaterThan(limit('eggs') * 0.55);
    expect(['great', 'enough']).toContain(keys.ending);
    expect(rough.cargo).toBeLessThan(steady.cargo - 10);
  }, 360_000);

  it('The Last Bus: gentle on a wet road gets her home asleep, rough does not', () => {
    setWetness(1);
    try {
      const gentle = play(44, { job: make('lastbus'), fromPickup: true }).result!;
      const keys = play(40, { job: make('lastbus'), fromPickup: true, keys: true }).result!;
      const rough = play(75, { job: make('lastbus'), fromPickup: true, rough: true }).result!;
      console.log(`last bus: gentle ${gentle.ending} ${gentle.cargo}% ${gentle.seconds.toFixed(0)} s of ${limit('lastbus')}; keys ${keys.ending} ${keys.cargo}% ${keys.seconds.toFixed(0)} s; rough ${rough.ending} ${rough.cargo}% ${rough.seconds.toFixed(0)} s`);
      expect(gentle.ending).toBe('great');
      expect(gentle.seconds).toBeGreaterThan(limit('lastbus') * 0.55);
      expect(['great', 'enough']).toContain(keys.ending);
      expect(rough.ending).not.toBe('great');
    } finally {
      setWetness(0);
    }
  }, 360_000);

  it('can be taken from anywhere: the drive to the pickup works too', () => {
    const run = play(55, { job: make('matchday') });
    expect(run.pickedAt).toBeGreaterThan(10);
    expect(run.result).not.toBeNull();
  }, 240_000);
});

// Calibration aid for the other jobs: JOBSWEEP=eggs npx vitest run tests/mission.test.ts -t jobsweep
describe.runIf(!!process.env.JOBSWEEP)('jobsweep', () => {
  it('each job at several paces and styles', () => {
    for (const id of (process.env.JOBSWEEP ?? '').split(',')) {
      const def = DELIVERIES.find((d) => d.id === id)!;
      const job = (host: MissionHost) => new Delivery(def, graph, w.land.sites, host);
      setWetness(def.setting?.weather === 'rain' ? 1 : 0);
      const row = (name: string, kmh: number, o: object) => {
        const r = play(kmh, { job, fromPickup: true, ...o }).result;
        console.log(`${id} ${name} ${kmh}: ${r ? `${r.ending} ${r.stars}* ${r.cargo}% ${r.seconds.toFixed(0)} s of ${def.timeLimit}` : 'did not finish'}`);
      };
      for (const kmh of [35, 45, 55, 65, 75]) row('smooth', kmh, {});
      for (const kmh of [40, 50, 60, 70]) row('keys', kmh, { keys: true });
      for (const kmh of [60, 80]) row('rough', kmh, { rough: true });
      setWetness(0);
    }
  }, 1_200_000);
});

// Calibration aid, not a pass/fail test: SWEEP=1 npx vitest run tests/mission.test.ts -t sweep
describe.runIf(!!process.env.SWEEP)('sweep', () => {
  it('keyboard driver at several paces', () => {
    for (const [rim, rate] of (process.env.SWEEP ?? '').split(';').map((p) => p.split(',').map(Number))) {
      if (rim) Cargo.rim = rim;
      if (rate) Cargo.rate = rate;
      console.log(`rim ${Cargo.rim} rate ${Cargo.rate}`);
      for (const kmh of [35, 45, 55, 65]) {
        const r = play(kmh, { keys: true }).result!;
        console.log(`keys ${kmh}: ${r.ending}, ${r.cargo}% left, ${r.seconds.toFixed(0)} s`);
      }
      for (const kmh of [40, 55, 65]) {
        const r = play(kmh).result!;
        console.log(`smooth ${kmh}: ${r.ending}, ${r.cargo}% left, ${r.seconds.toFixed(0)} s`);
      }
    }
  }, 600_000);
});
