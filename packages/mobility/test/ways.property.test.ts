/** The best way by public transport is that of a plain search through all lines and trips, on random networks (PHASE_5_PLAN.md §9, criterion 8). */
import fc from 'fast-check';
import { DAY, HOUR, MINUTE, unwrap } from '@cityscape/kernel';
import { createWorld } from '@cityscape/world';
import { expect, it } from 'vitest';
import { createLines, type Line, type VehicleData } from '../src/lines.js';
import { createRoutes, walkingTime } from '../src/route.js';
import { createWays } from '../src/ways.js';

/** Six by six crossings, 300 m from each other, which is near enough for a change. */
const SIZE = 6;
const nodes = Array.from({ length: SIZE * SIZE }, (_, n) => ({ x: 300 * (n % SIZE), y: 300 * Math.floor(n / SIZE) }));
const edges = nodes.flatMap((_, n) => [...(n % SIZE < SIZE - 1 ? [{ a: n, b: n + 1 }] : []), ...(n + SIZE < nodes.length ? [{ a: n, b: n + SIZE }] : [])]);

const vehicle = fc.record({ headway: fc.integer({ min: 2, max: 12 }), speed: fc.integer({ min: 15, max: 60 }), dwell: fc.integer({ min: 0, max: 40 }) });
const place = fc.nat({ max: nodes.length - 1 });
/** Through a whole row or column of crossings, where a change is often of use, or from any place to any other. */
const there = fc.oneof(
  fc.tuple(fc.nat({ max: SIZE - 1 }), fc.boolean()).map(([line, isRow]) => Array.from({ length: SIZE }, (_, i) => (isRow ? line * SIZE + i : i * SIZE + line))),
  fc.uniqueArray(place, { minLength: 2, maxLength: 6 }),
);
const network = fc.record({
  lines: fc.array(fc.record({ kind: fc.constantFrom('bus' as const, 'train' as const), there }), { minLength: 1, maxLength: 6 }),
  bus: vehicle,
  train: vehicle,
});

interface Ride {
  readonly line: number;
  readonly board: number;
  readonly alight: number;
  readonly at: number;
}

/** Every ride on every trip that starts after `now`, for somebody who can be at each stop at `ready(line, stop)`. */
function* rides(lines: readonly Line[], ready: (line: number, stop: number) => number): Generator<Ride> {
  for (const [line, { stops, timetable }] of lines.entries()) {
    for (let trip = 0; timetable.timeAt(0, trip, 0) <= 10 * HOUR; trip++) {
      for (let board = 0; board < stops.length; board++) {
        if (timetable.timeAt(0, trip, board) <= ready(line, board)) continue;
        for (let alight = board + 1; alight < stops.length; alight++) yield { line, board, alight, at: timetable.timeAt(0, trip, alight) };
      }
    }
  }
}

it('is never later than any other way with at most one change, and as fast as it says', () => {
  let changes = 0;
  fc.assert(
    fc.property(network, place, place, fc.integer({ min: 7 * HOUR, max: 10 * HOUR }), ({ lines: some, bus, train }, from, to, now) => {
      const world = unwrap(
        createWorld({
          nodes,
          edges,
          facilities: [],
          lines: some.map(({ kind, there }) => {
            const path = [...there, ...there.slice(0, -1).reverse()];
            return { kind, path: path.map((n) => nodes[n]!), stops: path.map((node, at) => ({ at, node })) };
          }),
        }),
      );
      const data = (numbers: typeof bus): VehicleData => ({ ...numbers, weekday: ['08:00', '10:00'], weekend: ['08:00', '10:00'], capacity: 1 });
      const lines = createLines(world, { mustSave: 0, bus: data(bus), train: data(train) }, () => 'weekday');
      // Trips after 10:00 do not exist, and all others are in `rides`.
      const routes = createRoutes(world);
      const walk = (a: number, b: number): number => walkingTime(routes.length([a], [b]));
      const ends = (rest: Iterable<Ride>): number => Math.min(...[...rest].filter((r) => exists(r)).map((r) => r.at + walk(lines[r.line]!.stops[r.alight]!, to)));
      const exists = ({ line, alight, at }: Ride): boolean => at - lines[line]!.timetable.offsets[alight]! <= 10 * HOUR;

      const onFoot = (line: number, stop: number): number => now + walk(from, lines[line]!.stops[stop]!);
      const first = [...rides(lines, onFoot)].filter(exists);
      /** When somebody who got off a ride can be at a stop of another line. */
      const after = ({ line, alight, at }: Ride): ((other: number, stop: number) => number) => (other, stop) => {
        const metres = walk(lines[line]!.stops[alight]!, lines[other]!.stops[stop]!);
        return other === line || metres > 4 * MINUTE ? DAY : at + metres;
      };
      // Of all rides from one stop to another, only the first can be of use.
      const earliest = first.filter((r) => !first.some((s) => s.line === r.line && s.alight === r.alight && s.at < r.at));
      const direct = ends(earliest);
      const changed = Math.min(...earliest.map((r) => ends(rides(lines, after(r)))));
      const best = Math.min(direct, changed);
      if (changed < direct) changes += 1;

      const way = createWays(lines, routes)([from], [to], now);
      expect(way === undefined ? Infinity : now + way.time).toBe(best);
      if (way === undefined) return;
      // The first ride is part of such a way: by it, or by a change after it, people are there in time.
      const mine = earliest.filter((r) => r.line === way.line && r.alight === way.alight);
      expect(mine.some((r) => r.board === way.board)).toBe(true);
      expect(Math.min(ends(mine), ends(rides(lines, after(mine[0]!))))).toBe(best);
    }),
    { numRuns: Math.max(300, Math.floor(Number(process.env['FC_NUM_RUNS'] ?? '1000') / 50)) },
  );
  // In 300 random networks, a change helps 6 to 22 times.
  expect(changes).toBeGreaterThan(0);
}, 120_000);
