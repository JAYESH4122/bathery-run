import { beforeAll, describe, expect, it } from 'vitest';
import { CELL } from '../src/world/terrain';
import { makeWorld, steepestRoad } from './world';

let w: Awaited<ReturnType<typeof makeWorld>>;
let hill: ReturnType<typeof steepestRoad>;
beforeAll(async () => {
  w = await makeWorld();
  hill = steepestRoad(w.land);
});

describe('the land', () => {
  it('physics ground is the drawn ground, including which way each square is split', () => {
    w.terrain.ensure(hill.x, hill.z);
    w.world.step();
    let worst = 0;
    for (let i = 0; i < 400; i++) {
      // Off-grid points on purpose: they tell the two possible diagonals apart.
      const x = hill.x + ((i * 37) % 100) - 50 + 0.9, z = hill.z + ((i * 61) % 100) - 50 + 2.7;
      worst = Math.max(worst, Math.abs(w.rayHeight(x, z) - w.land.meshAt(x, z)));
    }
    expect(worst).toBeLessThan(0.02);
  });

  it('keeps the hillside under the roads', () => {
    // Everywhere on the map: how the terrain mesh sits against the true road height.
    let worst = -Infinity, above = 0, checked = 0;
    for (const s of w.land.roads.segs) {
      for (let i = 0; i + 3 < s.pts.length; i += 2) {
        const dx = s.pts[i + 2] - s.pts[i], dz = s.pts[i + 3] - s.pts[i + 1];
        const len = Math.hypot(dx, dz) || 1;
        for (const t of [0.13, 0.5, 0.87]) {
          for (const o of [-1, -0.5, 0, 0.5, 1]) {
            const x = s.pts[i] + dx * t - (dz / len) * o * s.halfWidth, z = s.pts[i + 1] + dz * t + (dx / len) * o * s.halfWidth;
            const d = w.land.meshAt(x, z) - w.land.heightAt(x, z);
            worst = Math.max(worst, d);
            if (d > 0) above++;
            // The ribbon itself is drawn over whatever is left.
            expect(w.land.roadSurfaceAt(x, z)).toBeGreaterThan(w.land.meshAt(x, z) + 0.02);
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100000);
    // Kinks where two roads at different heights meet are the only places the mesh rises
    // above the true road height. They must stay rare and small.
    expect(above / checked).toBeLessThan(0.001);
    expect(worst).toBeLessThan(0.3);
  });

  it('keeps road gradients drivable', () => {
    expect(hill.grade).toBeGreaterThan(0.08);
    expect(hill.grade).toBeLessThan(0.3);
  });

  it('is continuous across tile edges', () => {
    // Step across a tile boundary in 5 cm steps: no cliffs.
    const x0 = Math.round(hill.x / 128) * 128;
    w.terrain.ensure(x0 - 2, hill.z);
    w.terrain.ensure(x0 + 2, hill.z);
    w.world.step();
    let prev = w.rayHeight(x0 - 1, hill.z + 1.3), worst = 0;
    for (let x = x0 - 0.95; x <= x0 + 1; x += 0.05) {
      const h = w.rayHeight(x, hill.z + 1.3);
      worst = Math.max(worst, Math.abs(h - prev));
      prev = h;
    }
    expect(worst).toBeLessThan(0.06);
    expect(CELL).toBe(4);
  });
});

describe('the jeep on hills', () => {
  it('rides on the road surface, not sunk into it', () => {
    w.setDown(hill.x, hill.z, hill.heading);
    w.step(2);
    for (const wheel of w.car.wheels) {
      expect(wheel.contact).toBe(true);
      expect(Math.abs(wheel.cy - w.land.heightAt(wheel.cx, wheel.cz))).toBeLessThan(0.04);
    }
  });

  it('stays put when parked on the steepest road', () => {
    w.setDown(hill.x, hill.z, hill.heading);
    w.step(1.5);
    const a = { ...w.car.body.translation() };
    w.step(8);
    const b = w.car.body.translation();
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.05);
  });

  it('pulls away uphill from a standstill', () => {
    w.setDown(hill.x, hill.z, hill.heading);
    w.step(1);
    const y0 = w.car.body.translation().y;
    w.step(4, { throttle: 1 });
    expect(w.car.forwardSpeed * 3.6).toBeGreaterThan(30);
    expect(w.car.body.translation().y).toBeGreaterThan(y0 + 1);
  });

  it('rolls downhill when the brake is off and the driver wants to go, and stops on the brake', () => {
    w.setDown(hill.x, hill.z, hill.heading + Math.PI);
    w.step(1);
    w.step(3, { throttle: 0.3 });
    expect(w.car.forwardSpeed).toBeGreaterThan(5);
    w.step(4, { brake: 1 });
    // Full brake from a roll: stopped, or creeping in reverse at most.
    expect(Math.abs(w.car.forwardSpeed)).toBeLessThan(9);
  });

  it('stays upright driving straight off the road across country', () => {
    w.setDown(hill.x, hill.z, hill.heading + Math.PI / 2);
    let minUp = 1;
    w.step(6, { throttle: 0.6 }, () => {
      minUp = Math.min(minUp, w.car.uy);
    });
    expect(minUp).toBeGreaterThan(0.6);
  });
});
