import { describe, expect, it } from 'vitest';
import { parseSave, Progress, SAVE_KEY, type Store } from '../src/game/progress';
import { CATALOGUE, DELIVERIES, resolveStop } from '../src/mission/jobs';
import { RoadGraph } from '../src/world/routing';
import { siteDistance } from '../src/world/sites';
import { loadLand } from './world';

function memory(initial?: string): Store & { text: string | null } {
  return {
    text: initial ?? null,
    getItem() { return this.text; },
    setItem(_k, v) { this.text = v; },
    removeItem() { this.text = null; },
  };
}
const run = (jobId: string, stars: number, cargo = 90, seconds = 300) => ({ jobId, stars, cargo, seconds, fare: stars ? 500 : 0, tip: stars === 3 ? 200 : 0 });

describe('progress', () => {
  it('starts a new driver with only the first job', () => {
    const p = new Progress(memory(), CATALOGUE);
    expect(p.started).toBe(false);
    expect(p.rank).toBe('New driver');
    expect(CATALOGUE.filter((j) => p.unlocked(j.id)).map((j) => j.id)).toEqual(['payasam']);
  });

  it('banks stars and rupees, and opens jobs as the reputation grows', () => {
    const p = new Progress(memory(), CATALOGUE);
    const first = p.record(run('payasam', 1));
    expect(first.gained).toBe(1);
    expect(first.unlocked).toEqual(['Match Day']);
    expect(p.data.rupees).toBe(500);
    const second = p.record(run('matchday', 3));
    expect(second.unlocked).toEqual(['Eggs Before Breakfast']);
    expect(second.rank).toBe('Stand regular');
    p.record(run('eggs', 3));
    expect(p.unlocked('lastbus')).toBe(true);
    expect(p.stars).toBe(7);
    expect(p.nextRank?.title).toBe("Bathery's favourite");
  });

  it('keeps the best run, counts every run, and never takes stars away', () => {
    const p = new Progress(memory(), CATALOGUE);
    p.record(run('payasam', 3, 95, 400));
    const worse = p.record(run('payasam', 1, 50, 500));
    expect(worse.best).toBe(false);
    expect(worse.gained).toBe(0);
    expect(p.best('payasam')).toMatchObject({ stars: 3, cargo: 95, runs: 2 });
    expect(p.record(run('payasam', 3, 95, 380)).best).toBe(true);
    expect(p.record(run('payasam', 0, 0, 100)).earned).toBe(0);
    expect(p.stars).toBe(3);
  });

  it('can earn every star there is', () => {
    const p = new Progress(memory(), CATALOGUE);
    for (const j of CATALOGUE) {
      expect(p.unlocked(j.id), j.title).toBe(true);
      p.record(run(j.id, 3));
    }
    expect(p.stars).toBe(p.maxStars);
    expect(p.rank).toBe('Pride of Bathery');
    expect(p.nextRank).toBeNull();
  });

  it('saves after every change and loads it back', () => {
    const store = memory();
    const p = new Progress(store, CATALOGUE);
    p.record(run('payasam', 2));
    expect(p.visit('jain-temple')).toBe(true);
    expect(p.visit('jain-temple')).toBe(false);
    p.set('largeText', true);
    p.tutorialDone();
    const again = new Progress(store, CATALOGUE);
    expect(again.started).toBe(true);
    expect(again.stars).toBe(2);
    expect(again.data.landmarks).toEqual(['jain-temple']);
    expect(again.settings.largeText).toBe(true);
    expect(again.data.tutorial).toBe(true);
  });

  it('resets progress but keeps the settings', () => {
    const store = memory();
    const p = new Progress(store, CATALOGUE);
    p.record(run('payasam', 3));
    p.set('highContrast', true);
    p.reset();
    const again = new Progress(store, CATALOGUE);
    expect(again.started).toBe(false);
    expect(again.stars).toBe(0);
    expect(again.settings.highContrast).toBe(true);
  });

  it('shrugs off a mangled or hostile save', () => {
    for (const text of ['', 'not json', '[]', '{"version":2}', '{"version":1,"rupees":"lots","jobs":{"payasam":{"stars":99}},"landmarks":[1,"a","a"],"settings":{"quality":"ultra","largeText":"yes"}}']) {
      const d = parseSave(text);
      expect(d.version).toBe(1);
      expect(d.rupees).toBeGreaterThanOrEqual(0);
      expect(d.settings.quality).toBe('auto');
      expect(d.settings.largeText).toBe(false);
      for (const j of Object.values(d.jobs)) expect(j.stars).toBeLessThanOrEqual(3);
    }
    expect(parseSave('{"version":1,"landmarks":[1,"a","a"]}').landmarks).toEqual(['a']);
  });

  it('carries on when the browser will not store anything', () => {
    const broken: Store = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() {} };
    const p = new Progress(broken, CATALOGUE);
    expect(() => p.record(run('payasam', 3))).not.toThrow();
    expect(p.unsaved).toBe(true);
    expect(p.stars).toBe(3);
    expect(new Progress(null, CATALOGUE).unsaved).toBe(false);
    expect(SAVE_KEY).toBe('bathery.save');
  });

  it('follows the system preference for reduced motion on a first run only', () => {
    expect(new Progress(memory(), CATALOGUE, true).settings.reduceMotion).toBe(true);
    const store = memory();
    new Progress(store, CATALOGUE, false).set('reduceMotion', false);
    expect(new Progress(store, CATALOGUE, true).settings.reduceMotion).toBe(false);
  });
});

describe('the job catalogue', () => {
  const land = loadLand(), graph = new RoadGraph(land.roads);
  it('offers the first job at once and the rest in order', () => {
    expect(CATALOGUE[0].needs).toBe(0);
    for (let i = 1; i < CATALOGUE.length; i++) {
      expect(CATALOGUE[i].needs).toBeGreaterThan(CATALOGUE[i - 1].needs);
      // Reachable without three stars on everything before it.
      expect(CATALOGUE[i].needs).toBeLessThanOrEqual(i * 2);
    }
    expect(new Set(CATALOGUE.map((j) => j.id)).size).toBe(CATALOGUE.length);
  });

  it('puts every stop on a road, with a drivable route between them', () => {
    for (const d of DELIVERIES) {
      const a = resolveStop(graph, land.sites, d.pickup), b = resolveStop(graph, land.sites, d.drop);
      for (const p of [a, b]) expect(land.roads.edgeAt(p.x, p.z), d.title).toBeLessThan(0);
      const r = graph.route(a.x, a.z, b.x, b.z);
      expect(r, d.title).not.toBeNull();
      expect(r!.length).toBeGreaterThan(1200);
      expect(r!.length).toBeLessThan(4500);
    }
  });

  it('never sends the player to a place of worship', () => {
    const worship = land.sites.filter((s) => ['jain', 'church', 'temple', 'mosque'].includes(s.kind));
    for (const d of DELIVERIES) {
      for (const stop of [d.pickup, d.drop]) {
        const p = resolveStop(graph, land.sites, stop);
        for (const s of worship) expect(siteDistance(s, p.x, p.z), `${d.title} at ${s.name}`).toBeGreaterThan(60);
      }
    }
  });
});
