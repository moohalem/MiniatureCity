/** The stage of a concert, its band and its audience (PHASE_7_PLAN.md §5.4). */
import { describe, expect, it } from 'vitest';
import { audienceIn, bandOn, lightsOf, STAGE, stageIn } from '../src/concert.js';
import { besides, contains, cornersOf } from '../src/geometry.js';
import { layoutCity } from '../src/layout.js';
import type { CityPlan } from '../src/types.js';

/** A park of 90 × 80 m between four streets. */
const [a, b, c, d] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 90 }, { x: 0, y: 90 }];
const plan: CityPlan = {
  footways: [],
  facilities: [{ type: 'park', footprint: [{ x: 45, y: 40 }, { x: 55, y: 40 }, { x: 55, y: 50 }, { x: 45, y: 50 }] }],
  lines: [],
  crossings: [],
  busStops: [],
  lots: [[a, b, c, d]],
  streets: [{ path: [a, b], main: true }, { path: [b, c], main: false }, { path: [c, d], main: false }, { path: [d, a], main: false }],
};
const { parks, trees } = layoutCity(plan, 'garden-suburb');
const park = parks[0]!;
const audience = audienceIn(park, trees);

describe('a concert', () => {
  it('has a stage inside the park, where no tree stands', () => {
    expect(parks.map(({ facility }) => facility)).toEqual([0]);
    for (const corner of cornersOf(park.stage)) expect(contains(park.outline, corner)).toBe(true);
    expect(trees.length).toBeGreaterThan(10);
    expect(trees.filter((tree) => besides(park.stage, tree) <= 0)).toEqual([]);
  });

  it('has room for 400 guests, who look at it and stand in nobody and nothing', () => {
    const guests = audience.slice(0, 400);
    expect(guests).toHaveLength(400);
    const { x, y } = stageIn(park);
    let closest = Infinity;
    guests.forEach((p, i) => {
      expect(Math.cos(p.angle - Math.atan2(y - p.y, x - p.x))).toBeCloseTo(1);
      expect(contains(park.outline, p)).toBe(true);
      expect(besides(park.stage, p)).toBeGreaterThan(1);
      expect(Math.min(...trees.map((tree) => Math.hypot(tree.x - p.x, tree.y - p.y)))).toBeGreaterThan(0.6);
      for (const q of guests.slice(i + 1)) closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y));
    });
    expect(closest).toBeGreaterThan(0.5);
    // The first ones are close to the stage.
    expect(Math.max(...guests.map((p) => Math.hypot(p.x - x, p.y - y)))).toBeLessThan(25);
  });

  it('has its band on the stage, and light in front of it', () => {
    const band = bandOn(park);
    for (const p of band) expect(besides({ ...park.stage, width: STAGE.width, depth: STAGE.depth }, p)).toBeLessThanOrEqual(0);
    for (const p of lightsOf(park)) expect(contains(park.outline, p)).toBe(true);
  });
});
