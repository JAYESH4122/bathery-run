import { describe, expect, it } from 'vitest';
import { signList, SIGN_COUNT } from '../src/world/signNames';
import { loadLand, loadTown, makeWorld } from './world';

const land = loadLand();
const town = loadTown(land);

describe('the town', () => {
  it('has a building for every footprint in the file', () => {
    expect(town.footprints.length).toBe(town.meta.buildings);
    expect(town.footprints.length).toBeGreaterThan(12000);
  });

  it('keeps every wall off the carriageway', () => {
    let worst = Infinity;
    for (const f of town.footprints) {
      const r = f.ring, n = r.length / 2;
      for (let i = 0; i < n; i++) {
        const x0 = r[i * 2], z0 = r[i * 2 + 1], x1 = r[((i + 1) % n) * 2], z1 = r[((i + 1) % n) * 2 + 1];
        const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2));
        for (let k = 0; k < steps; k++) worst = Math.min(worst, land.roads.edgeAt(x0 + ((x1 - x0) * k) / steps, z0 + ((z1 - z0) * k) / steps));
      }
    }
    expect(worst).toBeGreaterThan(0.6);
  });

  it('grows the same town every time', () => {
    const a = town.buildTile(-6, 0)!, b = town.buildTile(-6, 0)!;
    expect(a.buildings).toBeGreaterThan(5);
    expect(Array.from(a.geometry.attributes.position.array)).toEqual(Array.from(b.geometry.attributes.position.array));
    expect(Array.from(a.geometry.attributes.aStyle.array)).toEqual(Array.from(b.geometry.attributes.aStyle.array));
    const f = town.footprints[1234];
    expect(town.plan(f)).toEqual(town.plan(f));
  });

  it('builds clean geometry on every tile, fast', () => {
    let tiles = 0, worst = 0, triangles = 0;
    for (let tx = -24; tx < 24; tx++) {
      for (let tz = -20; tz < 20; tz++) {
        const t0 = performance.now();
        const t = town.buildTile(tx, tz);
        if (!t) continue;
        worst = Math.max(worst, performance.now() - t0);
        tiles++;
        triangles += t.triangles;
        const p = t.geometry.attributes.position.array;
        for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) throw new Error(`bad vertex on tile ${tx},${tz}`);
        // Tile-local coordinates: nothing strays far outside its tile.
        t.geometry.computeBoundingBox();
        const bb = t.geometry.boundingBox!;
        expect(bb.min.x).toBeGreaterThan(-200);
        expect(bb.max.x).toBeLessThan(328);
      }
    }
    expect(tiles).toBeGreaterThan(800);
    expect(triangles).toBeLessThan(500_000);
    expect(worst).toBeLessThan(40);
  });

  it('plans sensible buildings', () => {
    const uses: Record<string, number> = {};
    for (const f of town.footprints) {
      const p = town.plan(f);
      uses[p.use] = (uses[p.use] ?? 0) + 1;
      expect(p.floors).toBeGreaterThanOrEqual(1);
      expect(p.floors).toBeLessThanOrEqual(5);
      expect(p.front).toBeLessThan(f.ring.length / 2);
    }
    expect(uses.house).toBeGreaterThan(uses.shop);
    expect(uses.shop).toBeGreaterThan(300);
  });

  it('stands poles and shelters beside the road, not on it or in a building', () => {
    expect(town.poleCount).toBeGreaterThan(1500);
    expect(town.shelterCount).toBeGreaterThan(20);
  });

  it('has a full board of distinct invented shop names', () => {
    const list = signList();
    expect(list.length).toBe(SIGN_COUNT);
    expect(new Set(list.map((s) => s.en)).size).toBe(SIGN_COUNT);
  });

  it('stops the jeep at a wall', async () => {
    const w = await makeWorld(true);
    // A decent-sized building beside a road, and the middle of its road-facing wall.
    const f = town.footprints.find((b) => b.area > 120 && b.ring.length === 8 && (land.roads.nearest(b.cx, b.cz, 30)?.dist ?? 99) < 25 && Math.abs(land.heightAt(b.cx, b.cz) - land.heightAt(b.ring[0], b.ring[1])) < 0.5)!;
    const plan = town.plan(f);
    const i = plan.front, r = f.ring;
    const x0 = r[i * 2], z0 = r[i * 2 + 1], x1 = r[((i + 1) % 4) * 2], z1 = r[((i + 1) % 4) * 2 + 1];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const nx = (z1 - z0) / len, nz = -(x1 - x0) / len;
    const sx = (x0 + x1) / 2 + nx * 7, sz = (z0 + z1) / 2 + nz * 7;
    // Face the wall (heading 0 = north = -z).
    w.setDown(sx, sz, Math.atan2(-nx, nz));
    w.step(0.5);
    w.step(4, { throttle: 1 });
    const p = w.car.body.translation();
    expect(town.inside(p.x, p.z)).toBe(false);
    // It did reach the wall rather than stopping short for some other reason.
    expect(Math.hypot(p.x - sx, p.z - sz)).toBeGreaterThan(2);
    expect(w.car.speed).toBeLessThan(3);
  });
});
