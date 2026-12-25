import { describe, expect, it } from 'vitest';
import { Traffic } from '../src/traffic/traffic';
import { RoadGraph } from '../src/world/routing';
import { loadLand } from './world';

const land = loadLand();
const graph = new RoadGraph(land.roads);

function world(count = 24) {
  const traffic = new Traffic(land, graph, { count, stops: [] });
  // The jeep, parked on the left of the main road in the middle of town.
  const hit = land.roads.nearest(0, 0, 1e6, 7)!;
  const px = hit.x + hit.dz * hit.seg.halfWidth * 0.5, pz = hit.z - hit.dx * hit.seg.halfWidth * 0.5;
  traffic.populate(px, pz);
  return { traffic, px, pz };
}

describe('traffic', () => {
  it('fills the streets around the player', () => {
    const { traffic } = world();
    expect(traffic.vehicles.length).toBeGreaterThanOrEqual(20);
    const kinds = new Set(traffic.vehicles.map((v) => traffic.kinds[v.kind].id));
    expect(kinds.has('auto')).toBe(true);
    expect(kinds.has('car')).toBe(true);
  });

  it('keeps left, stays on the road and keeps moving', () => {
    const { traffic, px, pz } = world();
    let checks = 0, onLeft = 0, worstOff = -Infinity, moved = 0;
    for (let t = 0; t < 120; t += 1 / 30) {
      traffic.update(1 / 30, px, pz);
      for (const v of traffic.vehicles) {
        const seg = land.roads.segs[v.seg];
        const c = graph.project(seg, v.tx, v.tz);
        worstOff = Math.max(worstOff, c.dist - seg.halfWidth);
        moved += v.speed / 30;
        if (seg.oneway !== 0 || seg.halfWidth < 2) continue;
        // Left of travel is (dz, -dx).
        const lp = traffic.lane(v.seg, v.forward, v.d, 0.8, { x: 0, z: 0, dx: 0, dz: 0 });
        const side = (lp.x - c.x) * lp.dz + (lp.z - c.z) * -lp.dx;
        checks++;
        if (side > 0.25) onLeft++;
      }
    }
    expect(checks).toBeGreaterThan(10000);
    // Every lane point is on the left half of its road (bends make the projection a little loose).
    expect(onLeft / checks).toBeGreaterThan(0.98);
    expect(worstOff).toBeLessThan(0);
    // On average the fleet is rolling, not gridlocked.
    console.log(`mean speed ${(moved / 120 / traffic.opts.count).toFixed(1)} m/s`);
    expect(moved / 120 / traffic.opts.count).toBeGreaterThan(3);
  });

  it('never drives into a parked jeep', () => {
    const { traffic, px, pz } = world(30);
    let closest = Infinity;
    for (let t = 0; t < 180; t += 1 / 30) {
      traffic.update(1 / 30, px, pz);
      for (const v of traffic.vehicles) {
        // Clear space between the vehicle's box and the jeep's (about 3.8 x 1.7 m), in the vehicle's frame.
        const k = traffic.kinds[v.kind], fx = Math.sin(v.heading), fz = -Math.cos(v.heading);
        const ahead = Math.abs((px - v.x) * fx + (pz - v.z) * fz) - k.length / 2 - 1.9;
        const side = Math.abs((px - v.x) * fz - (pz - v.z) * fx) - k.width / 2 - 0.85;
        closest = Math.min(closest, Math.max(ahead, side));
      }
    }
    // Something did come past, and nothing came through.
    expect(closest).toBeLessThan(40);
    expect(closest).toBeGreaterThan(0.1);
  });

  it('drives round a jeep left sitting in the lane', () => {
    // Park in the left lane of a wide two-way road and count who gets past.
    const { traffic, px: cx, pz: cz } = world(30);
    const hit = land.roads.nearest(cx, cz, 400, 7)!;
    const off = hit.seg.halfWidth * 0.5;
    const px = hit.x + hit.dz * off, pz = hit.z - hit.dx * off;
    const side = new Map<object, number>();
    let passed = 0, closest = Infinity;
    for (let t = 0; t < 240; t += 1 / 30) {
      traffic.update(1 / 30, px, pz, 0);
      for (const v of traffic.vehicles) {
        const k = traffic.kinds[v.kind], fx = Math.sin(v.heading), fz = -Math.cos(v.heading);
        const along = (px - v.x) * fx + (pz - v.z) * fz;
        const ahead = Math.abs(along) - k.length / 2 - 1.9;
        const lat = Math.abs((px - v.x) * fz - (pz - v.z) * fx) - k.width / 2 - 0.85;
        closest = Math.min(closest, Math.max(ahead, lat));
        // Same direction as the jeep's lane, and it went from behind the jeep to in front of it.
        if (fx * hit.dx + fz * hit.dz > 0.7 && Math.hypot(px - v.x, pz - v.z) < 40) {
          const was = side.get(v);
          if (was !== undefined && was > 0 && along < -6) passed++;
          side.set(v, along < -6 ? -1 : along > 3 ? 1 : was ?? 0);
        }
      }
    }
    console.log(`passed the parked jeep: ${passed}, closest ${closest.toFixed(2)} m, horns ${traffic.honks.length}`);
    // Being in the way earns a horn or two, not a chorus.
    expect(traffic.honks.length).toBeGreaterThan(1);
    expect(traffic.honks.length).toBeLessThan(40);
    expect(passed).toBeGreaterThan(2);
    expect(closest).toBeGreaterThan(0.1);
  });

  it('does not pile vehicles into each other', () => {
    const { traffic, px, pz } = world(30);
    let overlaps = 0, pairs = 0;
    for (let t = 0; t < 120; t += 1 / 30) {
      traffic.update(1 / 30, px, pz);
      const vs = traffic.vehicles;
      for (let i = 0; i < vs.length; i++) {
        for (let j = i + 1; j < vs.length; j++) {
          pairs++;
          if (Math.hypot(vs[i].x - vs[j].x, vs[i].z - vs[j].z) < 1.4) overlaps++;
        }
      }
    }
    console.log(`overlapping pair-frames: ${overlaps} of ${pairs}`);
    expect(overlaps / pairs).toBeLessThan(0.0005);
  });

  it('stays off a blocked road', () => {
    const { traffic, px, pz } = world();
    const busy = traffic.vehicles[0].seg;
    graph.block(busy);
    traffic.clearSegment(busy);
    for (let t = 0; t < 60; t += 1 / 30) {
      traffic.update(1 / 30, px, pz);
      for (const v of traffic.vehicles) expect(v.seg).not.toBe(busy);
    }
    graph.block(busy, false);
  });
});
