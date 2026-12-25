import { describe, expect, it } from 'vitest';
import { Pedestrians } from '../src/traffic/pedestrians';
import { RoadGraph } from '../src/world/routing';
import { loadLand, loadTown } from './world';

const land = loadLand();
const town = loadTown(land);
const graph = new RoadGraph(land.roads);
const make = () => new Pedestrians(land, graph, { count: 30, blocked: (x, z) => town.inside(x, z, 0.35), busy: (x, z) => land.zoneAt(x, z) === 3 || Math.hypot(x, z) < 500 });

describe('pedestrians', () => {
  it('walk the verges: off the carriageway and out of the buildings', () => {
    const people = make();
    people.populate(0, 0);
    expect(people.walkers.length).toBeGreaterThan(20);
    let samples = 0, onRoad = 0, inWall = 0, walked = 0;
    const before = people.walkers.map((w) => [w.x, w.z]);
    for (let t = 0; t < 120; t += 1 / 20) {
      people.update(1 / 20, 0, 0, 0);
      for (const w of people.walkers) {
        samples++;
        // Their own road's edge must be behind them; crossing a side road's mouth is allowed.
        const seg = land.roads.segs[w.seg];
        if (graph.project(seg, w.x, w.z).dist < seg.halfWidth - 0.1) onRoad++;
        if (town.inside(w.x, w.z)) inWall++;
      }
    }
    people.walkers.forEach((w, i) => (walked += before[i] ? Math.hypot(w.x - before[i][0], w.z - before[i][1]) : 0));
    expect(onRoad / samples).toBeLessThan(0.01);
    expect(inWall / samples).toBeLessThan(0.002);
    expect(walked).toBeGreaterThan(100);
  });

  it('step back from a jeep that comes close', () => {
    const people = make();
    people.populate(0, 0);
    const w = people.walkers[0];
    const seg = land.roads.segs[w.seg];
    people.update(1 / 20, w.x + 50, w.z + 50, 0);
    const calm = graph.project(seg, w.x, w.z).dist;
    // A jeep passing 2 m away at 40 km/h.
    for (let t = 0; t < 1; t += 1 / 20) people.update(1 / 20, w.x + 2, w.z, 11);
    expect(graph.project(seg, w.x, w.z).dist).toBeGreaterThan(calm + 0.8);
  });
});
