import { describe, expect, it } from 'vitest';
import { PLACES } from '../src/mission/payasamRun';
import { Landmarks } from '../src/world/landmarks';
import { siteDistance, siteLocal, siteWorld } from '../src/world/sites';
import { loadLand, loadTown } from './world';

const land = loadLand();
const town = loadTown(land);
const marks = new Landmarks(land);
const probe = { t: 1, y: 0, edge: 1e9 };

describe('landmark plots', () => {
  it('has the Jain temple, both bus stations and four more', () => {
    const kinds = land.sites.map((s) => s.kind);
    expect(kinds).toContain('jain');
    expect(kinds).toContain('busstand');
    expect(land.sites.length).toBe(7);
    expect(new Set(land.sites.map((s) => s.name)).size).toBe(7);
  });

  it('converts between plot and world coordinates both ways, front towards the heading', () => {
    for (const s of land.sites) {
      const [x, z] = siteWorld(s, 3, -5);
      const [lx, lz] = siteLocal(s, x, z);
      expect(lx).toBeCloseTo(3, 6);
      expect(lz).toBeCloseTo(-5, 6);
      const [fx, fz] = siteWorld(s, 0, -1);
      expect(fx - s.x).toBeCloseTo(Math.sin(s.heading), 6);
      expect(fz - s.z).toBeCloseTo(-Math.cos(s.heading), 6);
    }
  });

  it('levels the ground on every plot and eases it back outside', () => {
    for (const s of land.sites) {
      let worst = 0;
      for (let i = 0; i <= 10; i++) for (let j = 0; j <= 10; j++) {
        const [x, z] = siteWorld(s, (i / 10 - 0.5) * (s.w - 1), (j / 10 - 0.5) * (s.d - 1));
        // Roads are benched to their own height, and their shoulders reach some metres out.
        const h = land.heightAt(x, z);
        if (land.roads.carve(x, z, probe).t < 1 || land.lastWaterT < 1) continue;
        worst = Math.max(worst, Math.abs(h - s.y));
      }
      expect(worst, s.name).toBeLessThan(0.01);
      // No cliff at the edge: a metre outside, the natural ground is within 60 cm of the plot.
      for (let i = 0; i < 16; i++) {
        const [x, z] = siteWorld(s, (i / 15 - 0.5) * s.w, -s.d / 2 - 1);
        const h = land.heightAt(x, z);
        if (land.roads.carve(x, z, probe).t < 1) continue;
        expect(Math.abs(h - s.y), s.name).toBeLessThan(0.6);
      }
    }
  });

  it('keeps generic buildings and the mission off the plots', () => {
    for (const f of town.footprints) {
      for (const s of land.sites) expect(siteDistance(s, f.cx, f.cz), s.name).toBeGreaterThan(0);
    }
    for (const p of [PLACES.pickup, PLACES.hall, PLACES.tree]) expect(marks.inside(p.x, p.z, 20)).toBe(false);
  });

  it('keeps every plot but the bus stand clear of the carriageway', () => {
    for (const s of land.sites) {
      if (s.kind === 'busstand') continue;
      for (let i = 0; i <= 20; i++) for (const [lx, lz] of [[(i / 20 - 0.5) * s.w, -s.d / 2], [(i / 20 - 0.5) * s.w, s.d / 2], [-s.w / 2, (i / 20 - 0.5) * s.d], [s.w / 2, (i / 20 - 0.5) * s.d]]) {
        const [x, z] = siteWorld(s, lx, lz);
        expect(land.roads.edgeAt(x, z), s.name).toBeGreaterThan(1);
      }
    }
  });
});

describe('landmark models', () => {
  it('builds all seven within a sensible triangle budget', () => {
    expect(marks.models.length).toBe(7);
    expect(marks.triangles).toBeGreaterThan(4000);
    expect(marks.triangles).toBeLessThan(40000);
    expect(marks.solids).toBeGreaterThan(100);
  });

  it('stays inside its plot and never stands on a road', () => {
    marks.models.forEach((mesh, i) => {
      const s = land.sites[i];
      const p = (mesh as unknown as { geometry: { attributes: { position: { count: number; getX(i: number): number; getY(i: number): number; getZ(i: number): number } } } }).geometry.attributes.position;
      let out = 0, onRoad = 0, top = 0;
      for (let v = 0; v < p.count; v += 7) {
        const lx = p.getX(v), lz = p.getZ(v);
        // Branches may hang a little way over the wall; nothing else may leave the plot.
        const over = p.getY(v) > 4 ? 2.5 : 0.3;
        if (Math.abs(lx) > s.w / 2 + over || Math.abs(lz) > s.d / 2 + over) out++;
        top = Math.max(top, p.getY(v));
        // The bus stand's paving slab runs under its roads; everything a vehicle could hit must keep off them (branches may reach over).
        const [x, z] = siteWorld(s, lx, lz);
        if (p.getY(v) > 0.3 && p.getY(v) < 4 && land.roads.edgeAt(x, z) < 0) onRoad++;
      }
      expect(out, s.name).toBe(0);
      expect(onRoad, s.name).toBe(0);
      expect(top, s.name).toBeGreaterThan(5);
      expect(top, s.name).toBeLessThan(20);
    });
  });

  it('names the landmark you are beside', () => {
    const s = land.sites[0];
    const [x, z] = siteWorld(s, 0, -s.d / 2 - 10);
    expect(marks.near(x, z, 25)?.name).toBe(s.name);
    expect(marks.near(x + 5000, z, 25)).toBeNull();
  });

  it('lays a path from each gate that stands back from its road, on clear ground', () => {
    expect(marks.paths.length).toBeGreaterThanOrEqual(2);
    for (const p of marks.paths) {
      const len = Math.hypot(p.bx - p.ax, p.bz - p.az);
      expect(len).toBeLessThan(90);
      expect(land.roads.edgeAt(p.bx, p.bz)).toBeLessThan(1.5);
      for (let t = 0.1; t < 1; t += 0.1) {
        const x = p.ax + (p.bx - p.ax) * t, z = p.az + (p.bz - p.az) * t;
        expect(town.inside(x, z, 0), `building on a path at ${x.toFixed(0)}, ${z.toFixed(0)}`).toBe(false);
        expect(marks.inside(x, z, 0)).toBe(true);
      }
    }
  });

  it('stops the camera at a landmark wall but not at open ground', () => {
    const s = land.sites.find((k) => k.kind === 'church')!;
    // Looking from the forecourt straight through the cathedral to the far side.
    const [ax, az] = siteWorld(s, 0, -s.d / 2 + 4), [bx, bz] = siteWorld(s, 0, s.d / 2 - 2);
    const t = marks.clearAlong(ax, az, bx, bz, s.y + 4);
    expect(t).toBeGreaterThan(0.05);
    expect(t).toBeLessThan(0.4);
    // Over the compound wall, across the forecourt: nothing in the way.
    const [cx, cz] = siteWorld(s, 0, -s.d / 2 - 8);
    expect(marks.clearAlong(ax, az, cx, cz, s.y + 4)).toBe(1);
    // And above the roofs.
    expect(marks.clearAlong(ax, az, bx, bz, s.y + 30)).toBe(1);
  });
});
