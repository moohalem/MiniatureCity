/** What the rain does to one walk, on a way that fits on a line (PHASE_6_PLAN.md §5.4). */
import { MINUTE } from '@cityscape/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRain, hasUmbrella, HURRIES, LOOKS_FOR_ROOF, metresAt, WALKS } from '../src/rain.js';
import type { Place } from '../src/pavement.js';

const SECOND = 1000;
/** People need 1 s for 1.35 m, and 1.6 times less in a hurry. */
const walk = (metres: number): number => (metres / 1.35) * SECOND;
const hurry = (metres: number): number => walk(metres) / 1.6;
/** Everybody on foot has green in the first 10 seconds of each minute. */
const lights = {
  green: () => 0,
  at: () => 'walk' as const,
  walk: (_: number, time: number, needs: number) => (time % MINUTE <= 10 * SECOND - needs ? time : Math.ceil(time / MINUTE) * MINUTE),
};
const door = (x: number, y = 5): Place => ({ x, y });
/** The doors are 5 m beside the pavement, which is the line from 0 to `length`. */
const rainAt = (doors: readonly number[], stops: readonly Place[] = []) => createRain([...doors.map((x) => door(x)), ...stops], doors.map((x) => ({ x, y: 0 })), lights);
/** Along the pavement with a point every 20 m, and then to the door of the goal. */
const wayTo = (length: number): number[] => [...Array.from({ length: Math.ceil(length / 20) }, (_, i) => 20 * i), length].flatMap((x) => [x, 0, walk(x)]).concat(length, 5, walk(length + 5));
/** The places, without the points where nothing changes. */
const at = (line: readonly number[], x: number): number[] => line.flatMap((_, i) => (i % 3 === 0 && Math.abs(line[i]! - x) < 1e-9 && line[i + 1] === 0 ? [line[i + 2]!] : []));
const close = (times: readonly number[]): unknown[] => times.map((time) => expect.closeTo(time, 6));

it('half of the people have an umbrella, also half of those with even numbers', () => {
  const people = Array.from({ length: 10_000 }, (_, i) => i);
  for (const some of [people, people.filter((i) => i % 2 === 0), people.filter((i) => i % 5 === 0)]) expect(some.filter(hasUmbrella).length / some.length).toBeCloseTo(0.5, 1);
});

describe('who has no umbrella when the rain starts', () => {
  const way = wayTo(200);

  it('hurries to the next door on the way, waits there for five minutes, and hurries on', () => {
    const line = rainAt([10, 70, 90]).onward(way, [], 1000, 30, LOOKS_FOR_ROOF);
    expect(line.slice(0, 3)).toEqual([30, 0, 1000]);
    const under = 1000 + hurry(40);
    expect(at(line, 70)).toEqual(close([under, under + 5 * MINUTE]));
    expect(at(line, 90)).toEqual([]);
    expect(line.slice(-3)).toEqual([200, 5, expect.closeTo(1000 + hurry(175) + 5 * MINUTE, 6)]);
  });

  it('stays where they are if that is under a roof, and waits at a bus stop too', () => {
    expect(at(rainAt([70]).onward(way, [], 0, 70, LOOKS_FOR_ROOF), 70)).toEqual(close([0, 0, 5 * MINUTE]));
    expect(at(rainAt([], [{ x: 47, y: 0, arm: 1 }]).onward(way, [], 0, 30, LOOKS_FOR_ROOF), 47)).toEqual(close([hurry(17), hurry(17) + 5 * MINUTE]));
  });

  it.each([
    ['every roof is more than 60 m ahead', [29, 91]],
    ['the only roof is on the other side of the street', []],
    ['the next door is that of the goal', [200]],
  ])('only hurries if %s', (_, doors) => {
    const rain = createRain([...doors.map((x) => door(x)), door(50, -20)], [...doors.map((x) => ({ x, y: 0 })), { x: 50, y: -10 }], lights);
    const from = doors[0] === 200 ? 150 : 30;
    expect(rain.onward(way, [], 0, from, LOOKS_FOR_ROOF).at(-1)).toBeCloseTo(hurry(205 - from), 6);
  });

  it('hurries to the other side of a zebra crossing first, and looks for a roof from there', () => {
    // From 20 to 40 m, they cross a street.
    const line = rainAt([95]).onward(way, [{ point: 1, node: 7 }], 9 * SECOND, 25, LOOKS_FOR_ROOF);
    expect(at(line, 40)).toEqual(close([9 * SECOND + hurry(15)]));
    expect(at(line, 95)).toHaveLength(2);
  });

  it('still waits at a red light, and never starts to cross at the end of green', () => {
    // 20 m take 9.3 s in a hurry, so they start in the first 0.7 s.
    for (const [start, starts] of [[0, 0], [600, 600], [900, MINUTE], [30 * SECOND, MINUTE]] as const) {
      const line = rainAt([]).onward(way, [{ point: 1, node: 7 }], start, 20, HURRIES);
      expect(at(line, 40)).toEqual(close([starts + hurry(20)]));
    }
  });
});

it('when the rain stops, people walk on as usual, but first leave a zebra crossing in a hurry', () => {
  const way = wayTo(200);
  expect(rainAt([70]).onward(way, [], 0, 70, WALKS)).toEqual([70, 0, 0, 80, 0, expect.closeTo(walk(10), 6), ...[100, 120, 140, 160, 180, 200].flatMap((x) => [x, 0, expect.closeTo(walk(x - 70), 6)]), 200, 5, expect.closeTo(walk(135), 6)]);
  expect(at(rainAt([]).onward(way, [{ point: 1, node: 7 }], 0, 30, WALKS), 60)).toEqual(close([hurry(10) + walk(20)]));
});

it('at any time and in any rain, somebody goes on from where they are, on the same way to the same goal, with at most one roof for five minutes', () => {
  const place = fc.nat({ max: 200 });
  /** As in `rain.ts`, with room for the last digits. */
  const NEARLY = 0.01 + 1e-6;
  fc.assert(
    fc.property(fc.array(place, { maxLength: 5 }), fc.nat({ max: 8 }), fc.array(fc.tuple(fc.nat({ max: 400 * SECOND }), fc.constantFrom(WALKS, HURRIES, LOOKS_FOR_ROOF)), { minLength: 1, maxLength: 5 }), (doors, zebra, changes) => {
      const [way, zebras, rain] = [wayTo(200), [{ point: zebra, node: 7 }], rainAt(doors)];
      let [line, start, done] = [way, 0, 0];
      for (const [after, pace] of changes) {
        const now = Math.min(start + after, line.at(-1)!);
        done += metresAt(line, now);
        const next = rain.onward(way, zebras, now, done, pace);
        // Whoever is less than 1 cm before a corner begins at the corner.
        expect(Math.abs(next[0]! - Math.min(done, 200))).toBeLessThanOrEqual(NEARLY);
        expect(Math.abs(next[1]! - Math.max(0, done - 200))).toBeLessThanOrEqual(NEARLY);
        expect(next.at(-3)).toBe(200);
        expect(next.at(-2)).toBe(5);
        expect(Math.abs(metresAt(next, Infinity) - (205 - done))).toBeLessThanOrEqual(NEARLY);
        for (let i = 3; i < next.length; i += 3) expect(next[i + 2]).toBeGreaterThanOrEqual(next[i - 1]!);
        // At most one minute for the light, and 5 minutes under a roof.
        expect(next.at(-1)! - now).toBeLessThanOrEqual(walk(205 - done) + MINUTE + (pace === LOOKS_FOR_ROOF ? 5 * MINUTE : 0) + 1);
        [line, start] = [next, now];
      }
    }),
    // 9 mm before the corner at 60 m.
    { examples: [[[], 0, [[44_438, WALKS], [0, WALKS]]]] },
  );
});
