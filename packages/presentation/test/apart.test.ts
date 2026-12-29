/** `apart` keeps people out of each other and out of vehicles (PHASE_7_PLAN.md §5.1). Small groups with fixed and with random places. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ASIDE_ROOM, BODY, Grid, keepApart, outOf, outOfWall, PATIENCE, ROOM, type Vehicle, type Walker } from '../src/apart.js';
import type { Point } from '../src/geometry.js';

const [STEP, SPEED] = [50, 0.00135];
const walker = (x: number, y: number, heading: number, more: Partial<Walker> = {}): Walker => ({ place: { x, y }, heading, walks: true, starts: Infinity, goal: { x: 0, y: 0 }, aside: ASIDE_ROOM, before: ROOM, behind: ROOM, wall: undefined, family: [{ x: 0, y: 0 }], queue: undefined, off: { x: 0, y: 0 }, pushed: { x: 0, y: 0 }, late: 0, ...more });
const at = ({ place, off }: Walker): Point => ({ x: place.x + off.x, y: place.y + off.y });
const gridOf = (vehicles: readonly Vehicle[]): Grid<Vehicle> => {
  const grid = new Grid<Vehicle>(8);
  for (const vehicle of vehicles) grid.add(vehicle, vehicle);
  return grid;
};
const closest = (walkers: readonly Walker[]): number => Math.min(...walkers.flatMap((a, i) => walkers.slice(i + 1).map((b) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y))));

/** Everybody walks on for some ms, a little later while they wait for a vehicle. */
function run(walkers: readonly Walker[], ms: number, vehicles: readonly Vehicle[] = [], see: () => void = () => undefined, step = STEP): void {
  const grid = gridOf(vehicles);
  for (let time = 0; time < ms; time += step) {
    const late = walkers.map((one) => one.late);
    keepApart(walkers, grid, step);
    walkers.forEach((one, i) => {
      const passed = one.walks ? (step - one.late + late[i]!) * SPEED : 0;
      one.place = { x: one.place.x + Math.cos(one.heading) * passed, y: one.place.y + Math.sin(one.heading) * passed };
    });
    see();
  }
}

describe('keepApart', () => {
  it.each([17, STEP, 83])('lets two people pass who walk towards each other on nearly the same line, and then they are back on it, with a picture every %d ms', (step) => {
    // Both keep to the right of their line, and one of them is not quite on it.
    const pair = [walker(0, 0, 0, { goal: { x: 0, y: -0.35 } }), walker(10, -0.3, Math.PI, { goal: { x: 0, y: 0.35 } })];
    let least = Infinity;
    run(pair, 10_000, [], () => (least = Math.min(least, closest(pair))), step);
    expect(least).toBeGreaterThan(BODY);
    for (const { off, goal } of pair) expect(Math.hypot(off.x - goal.x, off.y - goal.y)).toBeLessThan(0.05);
  });

  it('spreads a crowd that stands at one point', () => {
    const crowd = Array.from({ length: 6 }, () => walker(0, 0, 0, { walks: false }));
    run(crowd, 5000);
    expect(closest(crowd)).toBeGreaterThan(BODY);
  });

  it.each([17, 83])('keeps two crowds that go through each other apart, with a picture every %d ms', (step) => {
    const crowd = Array.from({ length: 40 }, (_, i) => walker((i % 2 === 0 ? -1 : 1) * (3 + (i >> 1) * 0.7), (i % 2 === 0 ? -0.35 : 0.35) + (((i * 7) % 10) - 4.5) * 0.14, i % 2 === 0 ? 0 : Math.PI));
    let [close, all] = [0, 0];
    run(crowd, 14_000, [], () => {
      for (const one of crowd) {
        all += 1;
        if (crowd.some((other) => other !== one && Math.hypot(at(one).x - at(other).x, at(one).y - at(other).y) < BODY)) close += 1;
      }
    }, step);
    expect(close / all).toBeLessThan(0.005);
  });

  it('keeps a family together when somebody comes towards it', () => {
    const family = walker(0, 0, 0, { family: [{ x: 0, y: 0 }, { x: 0, y: 0.62 }] });
    const other = walker(8, -0.75, Math.PI, { goal: { x: 0, y: 0.35 } });
    let least = Infinity;
    run([family, other], 7000, [], () => {
      for (const { x, y } of family.family) least = Math.min(least, Math.hypot(at(family).x + x - at(other).x, at(family).y + y - at(other).y));
    });
    expect(least).toBeGreaterThan(BODY - 0.05);
  });

  const car: Vehicle = { x: 5, y: 0, angle: Math.PI / 2, long: 4.4, wide: 1.8, moves: false };

  it('stops people before a car that stands in their way, but not forever', () => {
    const one = walker(0, 0, 0);
    run([one], 3000, [car]);
    expect(one.late).toBeGreaterThan(0);
    expect(outOf(car, at(one))).toBeGreaterThan(0.25);
    run([one], 7000, [car]);
    expect(one.late).toBeLessThan(PATIENCE);
    expect(at(one).x).toBeGreaterThan(7);
  });

  it('leads people past the corner of a car without a stop of more than a moment', () => {
    const one = walker(0, 1.9, 0);
    let nearest = Infinity;
    run([one], 7000, [car], () => (nearest = Math.min(nearest, outOf(car, at(one)))));
    expect(nearest).toBeGreaterThan(0.25);
    expect(at(one).x).toBeGreaterThan(7);
  });

  it('never moves anybody faster than 1 m a second or further than their room, and always in the same way', () => {
    const some = fc.record({ x: fc.double({ min: 0, max: 4, noNaN: true }), y: fc.double({ min: 0, max: 4, noNaN: true }), heading: fc.double({ min: -3, max: 3, noNaN: true }), walks: fc.boolean(), right: fc.double({ min: -1, max: 1, noNaN: true }) });
    fc.assert(
      fc.property(fc.array(some, { minLength: 1, maxLength: 15 }), fc.integer({ min: 10, max: 400 }), (people, step) => {
        const make = (): Walker[] => people.map(({ x, y, heading, walks, right }) => walker(x, y, heading, { walks, goal: { x: Math.sin(heading) * right, y: -Math.cos(heading) * right } }));
        const [walkers, twins] = [make(), make()];
        const vehicles = gridOf([car]);
        for (let i = 0; i < 10; i++) {
          const before = walkers.map(({ off }) => off);
          for (const group of [walkers, twins]) keepApart(group, vehicles, step);
          walkers.forEach(({ off, late }, j) => {
            expect(Math.hypot(off.x - before[j]!.x, off.y - before[j]!.y)).toBeLessThanOrEqual(step / 1000 + 1e-9);
            expect(Math.hypot(off.x, off.y)).toBeLessThanOrEqual(Math.hypot(ASIDE_ROOM, ROOM) + 1e-9);
            expect(late).toBeLessThanOrEqual(PATIENCE);
          });
        }
        expect(walkers).toEqual(twins);
      }),
    );
  });

  it('keeps people out of the wall beside a door, however many come out of it', () => {
    // The wall is at x = 0, and all of them come out of one door, along the wall.
    const crowd = Array.from({ length: 6 }, (_, i) => walker(0.3, i * 0.05, 1.3, { goal: { x: 0.5, y: -0.1 }, wall: { x: 0, y: 0, away: 0 } }));
    run(crowd, 3000, [], () => {
      for (const one of crowd) expect(at(one).x).toBeGreaterThan(BODY / 2 - 1e-9);
    });
    const inside = walker(0.3, 0, 1.3 + Math.PI, { wall: { x: 0, y: 0, away: 0 } });
    expect(outOfWall(inside, { x: -1, y: 0 }).x).toBeCloseTo(-0.1);
  });

  it('changes nothing while the city stands still', () => {
    const pair = [walker(0, 0, 0), walker(0, 0, 0)];
    keepApart(pair, new Grid<Vehicle>(8), 0);
    expect(pair.map(({ off }) => off)).toEqual([{ x: 0, y: 0 }, { x: 0, y: 0 }]);
  });
});
