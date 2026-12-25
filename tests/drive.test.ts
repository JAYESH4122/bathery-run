import { beforeAll, describe, expect, it } from 'vitest';
import type { RoadSeg } from '../src/world/roads';
import { DT, makeWorld } from './world';

let w: Awaited<ReturnType<typeof makeWorld>>;
beforeAll(async () => {
  w = await makeWorld();
});

/** A long route along main roads: from the town centre, keep taking the straightest continuation. */
function route(minLength: number): [number, number][] {
  const roads = w.land.roads;
  const start = roads.nearest(0, 0, 1e6, 7)!;
  let seg: RoadSeg = start.seg, forward = true;
  const pts: [number, number][] = [];
  const used = new Set<RoadSeg>();
  let length = 0;
  while (length < minLength) {
    used.add(seg);
    const n = seg.pts.length / 2;
    for (let k = 0; k < n; k++) {
      const i = forward ? k : n - 1 - k;
      const p: [number, number] = [seg.pts[i * 2], seg.pts[i * 2 + 1]];
      const last = pts[pts.length - 1];
      if (last) length += Math.hypot(p[0] - last[0], p[1] - last[1]);
      pts.push(p);
    }
    const j: number = forward ? seg.b : seg.a;
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const dx = b[0] - a[0], dz = b[1] - a[1], dl = Math.hypot(dx, dz) || 1;
    let best: { seg: RoadSeg; forward: boolean; score: number } | null = null;
    for (const s of roads.segs) {
      if (used.has(s) || s.cls.rank < 5 || (s.a !== j && s.b !== j)) continue;
      const f: boolean = s.a === j;
      const m = s.pts.length;
      const ex = f ? s.pts[2] - s.pts[0] : s.pts[m - 4] - s.pts[m - 2], ez = f ? s.pts[3] - s.pts[1] : s.pts[m - 3] - s.pts[m - 1];
      const straight = (ex * dx + ez * dz) / ((Math.hypot(ex, ez) || 1) * dl);
      // No doubling back: a route for a person, not a three-point turn.
      if (straight < 0) continue;
      const score = straight + s.cls.rank * 0.05;
      if (!best || score > best.score) best = { seg: s, forward: f, score };
    }
    if (!best) break;
    seg = best.seg;
    forward = best.forward;
  }
  return pts;
}

describe('driving the real roads', () => {
  it('follows a main road for over a kilometre at speed without drama', () => {
    const pts = route(1600);
    let routeLength = 0;
    for (let i = 1; i < pts.length; i++) routeLength += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    expect(routeLength).toBeGreaterThan(1000);
    const heading = Math.atan2(pts[1][0] - pts[0][0], -(pts[1][1] - pts[0][1]));
    w.setDown(pts[0][0], pts[0][1], heading);
    w.step(1);
    let target = 1, minUp = 1, airTime = 0, worstOff = 0, peakKmh = 0, done = false;
    const car = w.car;
    for (let t = 0; t < 150 && !done; t += DT) {
      const p = car.body.translation();
      // Pure pursuit: aim at the route point about 14 m ahead.
      while (target < pts.length - 1 && Math.hypot(pts[target][0] - p.x, pts[target][1] - p.z) < 14) target++;
      if (target >= pts.length - 1) done = true;
      const want = Math.atan2(pts[target][0] - p.x, -(pts[target][1] - p.z));
      let err = want - car.heading;
      while (err > Math.PI) err -= 2 * Math.PI;
      while (err < -Math.PI) err += 2 * Math.PI;
      const kmh = car.forwardSpeed * 3.6;
      const limit = Math.abs(err) > 0.5 ? 25 : Math.abs(err) > 0.2 ? 40 : 65;
      w.step(DT, { steer: Math.max(-1, Math.min(1, err * 2.2)), throttle: kmh < limit ? 0.8 : 0, brake: kmh > limit + 8 ? 0.6 : 0 });
      minUp = Math.min(minUp, car.uy);
      if (car.airborne) airTime += DT;
      peakKmh = Math.max(peakKmh, kmh);
      const hit = w.land.roads.nearest(p.x, p.z, 40);
      worstOff = Math.max(worstOff, hit ? hit.dist - hit.seg.halfWidth : 40);
    }
    expect(done).toBe(true);
    expect(peakKmh).toBeGreaterThan(55);
    // Never tips, never leaves the ground for long. The simple test driver cuts corners,
    // so it may put wheels on the verge, but it must not end up in the scenery.
    expect(minUp).toBeGreaterThan(0.85);
    expect(airTime).toBeLessThan(0.5);
    expect(worstOff).toBeLessThan(6);
  });
});
