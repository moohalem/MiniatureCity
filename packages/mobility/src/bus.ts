/** The bus route: its data in the `core` pack (ADR-025), its timetable, and the best ride between two places. */
import { DAY, HOUR, MINUTE, WEEK_DAYS, type DayOfWeek, type Duration } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { z } from 'zod';
import { pointOnLine, walkingTime, type Point, type Routes } from './route.js';

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time from "00:00" to "23:59"');
/** The first and the last departure from the first stop. Times compare as text. */
const service = z.tuple([time, time]).refine(([first, last]) => first <= last, 'the last departure is before the first');
const positive = z.int().min(1);

export const busSchema = z.strictObject({
  weekday: service,
  weekend: service,
  /** Minutes between departures. */
  headway: positive,
  capacity: positive,
  /** In km/h, between stops. */
  speed: positive,
  /** Seconds at each stop. */
  dwell: z.int().min(0),
});
export type BusData = z.output<typeof busSchema>;

const SECOND = 1000;
const msOfDay = (hhmm: string): number => Number(hhmm.slice(0, 2)) * HOUR + Number(hhmm.slice(3)) * MINUTE;

/**
 * When each trip is where. A trip goes from the first stop to the last, and has a number that counts from
 * 0 on each day. Buses are always on time, so nothing about them is stored. All times are in ms.
 */
export interface Timetable {
  /** From the start of a trip until it reaches each stop. */
  readonly offsets: readonly number[];
  /** When trip `trip` of `day` reaches `stop`. */
  timeAt(day: number, trip: number, stop: number): number;
  /** The first trip of `day` that reaches `stop` later than `after`. */
  nextTrip(day: number, stop: number, after: number): number | undefined;
  /** The trip that starts after this one, on the same or the next day. */
  following(day: number, trip: number): { readonly day: number; readonly trip: number };
  /** The trips that have started and have not reached the last stop yet. A bus that still stands at the first stop counts. */
  onRoad(now: number): number[];
  /** Does every trip end on the day on which it starts? */
  readonly endsBeforeMidnight: boolean;
}

export function createTimetable(bus: BusData, world: WorldView, startDayOfWeek: DayOfWeek): Timetable {
  const offsets = [0];
  for (let stop = 1; stop < world.stopCount; stop++) {
    const metres = world.stopDistance(stop) - world.stopDistance(stop - 1);
    offsets.push(offsets[stop - 1]! + (bus.dwell + Math.ceil((metres * 3.6) / bus.speed)) * SECOND);
  }
  const headway = bus.headway * MINUTE;
  const plan = ([first, last]: BusData['weekday']): { first: number; trips: number } => ({ first: msOfDay(first), trips: Math.floor((msOfDay(last) - msOfDay(first)) / headway) + 1 });
  const [weekday, weekend] = [plan(bus.weekday), plan(bus.weekend)];
  const planOf = (day: number): typeof weekday => ((startDayOfWeek + day) % WEEK_DAYS >= 5 ? weekend : weekday);
  return {
    offsets,
    timeAt: (day, trip, stop) => day * DAY + planOf(day).first + trip * headway + offsets[stop]!,
    nextTrip: (day, stop, after) => {
      const { first, trips } = planOf(day);
      const trip = Math.max(0, Math.floor((after - day * DAY - first - offsets[stop]!) / headway) + 1);
      return trip < trips ? trip : undefined;
    },
    following: (day, trip) => (trip + 1 < planOf(day).trips ? { day, trip: trip + 1 } : { day: day + 1, trip: 0 }),
    onRoad: (now) => {
      const day = Math.floor(now / DAY);
      const { first, trips } = planOf(day);
      return Array.from({ length: trips }, (_, trip) => trip).filter((trip) => {
        const since = now - day * DAY - first - trip * headway;
        return since >= 0 && since < offsets.at(-1)!;
      });
    },
    endsBeforeMidnight: [weekday, weekend].every(({ first, trips }) => first + (trips - 1) * headway + offsets.at(-1)! < DAY),
  };
}

/** Where a bus is `since` ms after its trip started. It waits at each stop, and drives evenly in between. */
export function busPosition(world: WorldView, { offsets }: Timetable, dwell: number, since: number): Point {
  const next = offsets.findIndex((offset) => offset > since);
  const stop = (next < 0 ? offsets.length : next) - 1;
  let metres = world.stopDistance(stop);
  if (next > 0) {
    const leaves = offsets[stop]! + dwell * SECOND;
    metres += (world.stopDistance(next) - metres) * (Math.max(0, since - leaves) / (offsets[next]! - leaves));
  }
  return pointOnLine(Array.from({ length: world.routePointCount }, (_, i) => ({ x: world.routeX(i), y: world.routeY(i) })), metres);
}

export interface Ride {
  /** The stops where to get on and off. */
  readonly board: number;
  readonly alight: number;
  /** From now until the entrance, walking and waiting included. */
  readonly time: Duration;
}

/**
 * The best way by bus at `now`, with the walks before and after it; `undefined` if no trip comes any
 * more today. The earliest arrival wins, then the shorter walk, then the lower stop numbers.
 */
export function bestRide(world: WorldView, routes: Routes, timetable: Timetable, starts: readonly number[], ends: readonly number[], now: number): Ride | undefined {
  const day = Math.floor(now / DAY);
  const stops = Array.from({ length: world.stopCount }, (_, stop) => stop);
  const toStop = stops.map((stop) => walkingTime(routes.find(starts, [world.stopNode(stop)]).length));
  const fromStop = stops.map((stop) => walkingTime(routes.find([world.stopNode(stop)], ends).length));
  let best: (Ride & { walk: number }) | undefined;
  for (const board of stops) {
    const trip = timetable.nextTrip(day, board, now + toStop[board]!);
    if (trip === undefined) continue;
    for (const alight of stops.slice(board + 1)) {
      const time = (timetable.timeAt(day, trip, alight) + fromStop[alight]! - now) as Duration;
      const walk = toStop[board]! + fromStop[alight]!;
      if (best === undefined || time < best.time || (time === best.time && walk < best.walk)) best = { board, alight, time, walk };
    }
  }
  return best && { board: best.board, alight: best.alight, time: best.time };
}
