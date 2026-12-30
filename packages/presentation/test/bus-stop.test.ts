/** People at a bus stop with its sign, shelter and bench (PHASE_7_5_PLAN.md §9, criterion 7): a street from west to east, 7 m wide, with pavements of 3 m. */
import { expect, it } from 'vitest';
import { BODY } from '../src/apart.js';
import { placeStops, spotsOf, thingsOf } from '../src/bus-stop.js';
import { besides } from '../src/geometry.js';
import { nearestTo } from '../src/pick.js';
import { Motion } from '../src/motion.js';
import type { House, PlacedStop, State } from '../src/types.js';

const [west, east] = [{ x: 0, y: 0 }, { x: 200, y: 0 }];
const plan = { streets: [{ path: [west, east], main: false }], lines: [{ kind: 'bus' as const, path: [west, east, west], stops: [west] }], crossings: [] };
const [KERB, MIDDLE] = [-3.5, -5];
const stop = { x: 100, y: MIDDLE, angle: 0, calls: [{ line: 0, stop: 0 }] };
const house = (x: number, y: number): House => ({ x, y, angle: Math.PI, width: 6, depth: 8, facility: 0, type: 'house', floors: 2, pitched: false });
const place = (houses: readonly House[] = []): PlacedStop => placeStops([stop], { roads: () => [{ a: west, b: east, reach: 3.5 }], houses: () => houses, parking: [], zebras: [], stations: [], pillars: [] })[0]!;
const waits = (id: number): State => ({ kind: 'person', id, from: 0, does: 'waits', x: stop.x, y: stop.y, at: { line: 0, stop: 0 } }) as State;
/** Along the pavement, past the stop. */
const passes = (id: number, from: number, to: number, time: number): State => ({ kind: 'person', id, from: time, does: 'moves', line: [from, MIDDLE, time, to, MIDDLE, time + Math.abs(to - from) * 740] }) as State;

it('130 people wait in rows, clear of the 1.25 m beside the road, of the posts, the sign and the bench', () => {
  const placed = place();
  expect(placed.shelter).toBe(0);
  // Nothing on the ground stands in the free strip, and the roof does not reach over the road.
  const things = thingsOf(placed);
  const onGround = things.filter(({ from }) => (from ?? 0) < 2);
  for (const { y, depth } of onGround) expect(KERB - (y + depth / 2)).toBeGreaterThan(1.25);
  for (const { y, depth } of things) expect(KERB - (y + depth / 2)).toBeGreaterThan(1);
  const motion = new Motion(plan, [], [], [], [placed]);
  motion.hear({ now: 0, complete: true, states: Array.from({ length: 130 }, (_, i) => waits(i)) }, 0);
  for (let time = 0; time <= 20_000; time += 100) motion.moveTo(time);
  const all = [...motion.all()];
  expect(all).toHaveLength(130);
  for (const one of all) {
    expect(KERB - (one.y + BODY / 2)).toBeGreaterThanOrEqual(1.25 - 1e-6);
    // On the pavement. The last ones stand up to 10 cm behind it, and not further, as they did before.
    expect(one.y).toBeGreaterThan(-6.61);
    for (const thing of onGround) expect(besides(thing, one), `${one.id} and a thing of ${thing.kind}`).toBeGreaterThan(BODY / 2 - 0.05);
  }
  // Nobody stands in somebody else.
  for (const a of all) for (const b of all) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.4);
});

it('people wait below the roof first, also where the shelter had to move along the pavement', () => {
  for (const x of [98.5, 101.5]) {
    const placed = place([house(x, -14)]);
    expect(Math.abs(placed.shelter!)).toBeGreaterThan(1);
    const motion = new Motion(plan, [], [], [], [placed]);
    motion.hear({ now: 0, complete: true, states: Array.from({ length: 30 }, (_, i) => waits(i)) }, 0);
    for (let time = 0; time <= 20_000; time += 100) motion.moveTo(time);
    const all = [...motion.all()].sort((a, b) => a.id - b.id);
    const isBelow = (one: { readonly x: number }): boolean => Math.abs(one.x - (stop.x + placed.shelter!)) < 2.2;
    expect(all.slice(0, 12).every(isBelow)).toBe(true);
    // The others stand beside it, and nobody further away than without it.
    expect(all.filter(isBelow).length).toBeLessThan(18);
    for (const one of all) expect(Math.abs(one.x - stop.x)).toBeLessThan(9.6);
  }
});

it('whoever walks past does not walk through the bench, the posts or the sign, also in a crowd', () => {
  const placed = place();
  const onGround = thingsOf(placed).filter(({ from }) => (from ?? 0) < 1.9);
  const motion = new Motion(plan, [], [], [], [placed]);
  const walkers = Array.from({ length: 24 }, (_, i) => (i % 2 === 0 ? passes(i, 80, 120, 500 * i) : passes(i, 120, 80, 500 * i)));
  motion.hear({ now: 0, complete: true, states: walkers }, 0);
  let near = 0;
  for (let time = 0; time <= 45_000; time += 100) {
    motion.moveTo(time);
    for (const one of motion.all()) {
      near += Number(Math.abs(one.x - 100) < 2);
      for (const thing of onGround) expect(besides(thing, one), `${one.id} and a thing of ${thing.kind} at ${time}`).toBeGreaterThan(0);
    }
  }
  expect(near).toBeGreaterThan(100);
});

it('the shelter moves up to 4 m for a door, and without room there is only the sign', () => {
  const moved = place([house(100, -14)]);
  expect(Math.abs(moved.shelter!)).toBeGreaterThan(2.2);
  expect(Math.abs(moved.shelter!)).toBeLessThanOrEqual(4);
  const without = place([92, 96, 100, 104, 108].map((x) => house(x, -14)));
  expect(without.shelter).toBeUndefined();
  expect(thingsOf(without)).toHaveLength(2);
  expect(Math.min(...[92, 96, 100, 104, 108].map((x) => Math.abs(x - 100 - without.sign)))).toBeGreaterThan(0.9);
});

it('a click on the sign or the roof hits the stop, and one on somebody below the roof hits them', () => {
  const placed = place();
  const eye = { x: 100, y: 15, up: 12 };
  const hit = (x: number, y: number, up: number): string | undefined => {
    const people = [{ x: 101, y: -5.5, up: 0.9, radius: 1, what: 'person' }];
    return nearestTo([...people, ...spotsOf(placed).map((spot) => ({ ...spot, what: 'stop' }))], (thing) => thing, eye, { x: x - eye.x, y: y - eye.y, up: up - eye.up })?.thing.what;
  };
  expect([hit(100 + placed.sign, -6.4, 2.3), hit(100, -5.5, 2.4), hit(98.5, -5.5, 2.4), hit(101, -5.5, 0.9), hit(100, 0, 0)]).toEqual(['stop', 'stop', 'stop', 'person', undefined]);
});
