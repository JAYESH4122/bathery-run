import { beforeAll, describe, expect, it } from 'vitest';
import { measure, type Report } from './harness';

/**
 * Handling is the product in milestone 1, so its numbers are pinned here.
 * The bands are deliberately wide: they catch "the jeep is broken", not taste.
 * Print the exact numbers with `npm run telemetry`.
 */
let r: Report;
beforeAll(async () => {
  r = await measure();
});

describe('jeep handling', () => {
  it('sits still at ride height', () => {
    expect(r.restSpeed).toBeLessThan(0.02);
    expect(Math.abs(r.restHeightError)).toBeLessThan(0.02);
  });
  it('accelerates like a lively hill jeep', () => {
    expect(r.t0to60).toBeGreaterThan(2.8);
    expect(r.t0to60).toBeLessThan(5.5);
    expect(r.topSpeedKmh).toBeGreaterThan(100);
    expect(r.topSpeedKmh).toBeLessThan(135);
  });
  it('stops hard', () => {
    expect(r.brakeG).toBeGreaterThan(0.75);
    expect(r.brake80m).toBeLessThan(34);
  });
  it('grips in a steady corner without sliding', () => {
    expect(r.skidpadG).toBeGreaterThan(0.6);
    expect(r.skidpadSlipDeg).toBeLessThan(8);
    expect(r.liftOffPeakSlipDeg).toBeLessThan(14);
  });
  it('slides on the handbrake and comes back on its own', () => {
    expect(r.handbrakePeakSlipDeg).toBeGreaterThan(30);
    expect(r.handbrakePeakSlipDeg).toBeLessThan(75);
    expect(r.handbrakeRecoverS).toBeLessThan(3.5);
    expect(r.handbrakeExitKmh).toBeGreaterThan(30);
  });
  it('does not spin under power or roll over', () => {
    expect(r.powerSlideSpun).toBe(false);
    expect(r.slalomMinUp).toBeGreaterThan(0.9);
    expect(r.jTurnMinUp).toBeGreaterThan(0.9);
  });
  it('leans visibly in corners', () => {
    expect(r.slalomPeakRollDeg).toBeGreaterThan(3.5);
    expect(r.slalomPeakRollDeg).toBeLessThan(10);
  });
  it('is slower off the road and limited in reverse', () => {
    expect(r.offroadTopKmh).toBeLessThan(r.topSpeedKmh - 25);
    expect(r.reverseKmh).toBeGreaterThan(-36);
    expect(r.reverseKmh).toBeLessThan(-15);
  });
});
