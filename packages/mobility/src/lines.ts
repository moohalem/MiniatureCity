/** The lines of public transport: their numbers in the data packs (ADR-025), and their timetables. How they drive is in `vehicles.ts`. */
import { DAY, HOUR, KernelError, MINUTE, type DayKind } from '@cityscape/kernel';
import type { LineKind, WorldView } from '@cityscape/world';
import { z } from 'zod';

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time from "00:00" to "23:59"');
/** The first and the last departure from the first stop. Times compare as text. */
const service = z.tuple([time, time]).refine(([first, last]) => first <= last, 'the last departure is before the first');
const positive = z.int().min(1);

/** The `bus` section of the `core` pack, and the numbers of a bus or a train in the `cities` pack. */
export const busSchema = z.strictObject({
  weekday: service,
  weekend: service,
  /** Minutes between departures. */
  headway: positive,
  capacity: positive,
  /** Of the timetable, in km/h, between stops. */
  speed: positive,
  /** Seconds at each stop. */
  dwell: z.int().min(0),
});
export type VehicleData = z.output<typeof busSchema>;

const transport = z.strictObject({
  /** The id of a size. A size without a row, and the authored district, have the bus of the `core` pack, which need not save any time. */
  size: z.string(),
  /** People take a line if it saves at least this many minutes compared with walking. */
  mustSave: z.int().min(0),
  /** Seconds between the street and a platform of the train. */
  stairs: z.int().min(0),
  bus: busSchema,
  train: busSchema,
});
/** The `transport` section of the `cities` pack. */
export const transportSchema = z.array(transport).refine((rows) => rows.every(({ size }, i) => rows.findIndex((r) => r.size === size) === i), 'repeats a size');
export type TransportData = Pick<z.output<typeof transport>, 'mustSave' | 'bus'> & { readonly train?: VehicleData; readonly stairs?: number };

const SECOND = 1000;
const msOfDay = (hhmm: string): number => Number(hhmm.slice(0, 2)) * HOUR + Number(hhmm.slice(3)) * MINUTE;

/** When each trip should be where. A trip goes from the first stop to the last, and has a number that counts from 0 on each day. All times are in ms. */
export interface Timetable {
  /** From the start of a trip until it reaches each stop. */
  readonly offsets: readonly number[];
  /** When trip `trip` of `day` should reach `stop`. */
  timeAt(day: number, trip: number, stop: number): number;
  /** The first trip of `day` that should reach `stop` later than `after`. */
  nextTrip(day: number, stop: number, after: number): number | undefined;
  /** The trip that starts after this one, on the same or the next day. */
  following(day: number, trip: number): { readonly day: number; readonly trip: number };
  /** Does every trip end on the day on which it starts? */
  readonly endsBeforeMidnight: boolean;
}

export interface Line {
  readonly kind: LineKind;
  readonly capacity: number;
  /** How long the doors are open at a stop, in ms. */
  readonly dwell: number;
  /** The pedestrian node of each stop. */
  readonly stops: readonly number[];
  readonly timetable: Timetable;
}

/** The node to which a bus goes on from the point `at` of its line. The last trip ends where the first one began. */
export const nodeAfter = (world: WorldView, line: number, at: number): number => world.lineNode(line, at + 1 < world.linePointCount(line) ? at + 1 : 1)!;

/** All lines of the world. A bus is expected to wait `waitAtCrossing` seconds at each crossing. Throws if one has no numbers, or ends after midnight. */
export function createLines(world: WorldView, { bus, train }: TransportData, dayKindOf: (day: number) => DayKind, waitAtCrossing = 0): Line[] {
  return Array.from({ length: world.lineCount }, (_, line) => {
    const kind = world.lineKind(line);
    const data = kind === 'bus' ? bus : train;
    if (data === undefined) throw new KernelError('range', `the data packs have no numbers for the train of line ${line}`);
    const timetable = createTimetable(data, world, line, dayKindOf, waitAtCrossing);
    if (!timetable.endsBeforeMidnight) throw new KernelError('range', `the last trip of line ${line} does not reach the last stop before midnight`);
    return { kind, capacity: data.capacity, dwell: data.dwell * SECOND, stops: Array.from({ length: world.stopCount(line) }, (_, stop) => world.stopNode(line, stop)), timetable };
  });
}

export function createTimetable(data: VehicleData, world: WorldView, line: number, dayKindOf: (day: number) => DayKind, waitAtCrossing = 0): Timetable {
  /** 1 for each node where a street for cars ends. */
  const isCrossing = new Uint8Array(world.nodeCount);
  if (world.lineKind(line) === 'bus') for (let s = 0; s < world.streetCount; s++) for (const i of [0, world.streetNodeCount(s) - 1]) isCrossing[world.streetNode(s, i)] = 1;
  const offsets = [0];
  for (let stop = 1; stop < world.stopCount(line); stop++) {
    const metres = world.stopDistance(line, stop) - world.stopDistance(line, stop - 1);
    let crossings = 0;
    for (let i = world.stopAt(line, stop - 1) + 1; i <= world.stopAt(line, stop); i++) crossings += isCrossing[world.lineNode(line, i) ?? -1] ?? 0;
    offsets.push(offsets[stop - 1]! + (data.dwell + crossings * waitAtCrossing + Math.ceil((metres * 3.6) / data.speed)) * SECOND);
  }
  const headway = data.headway * MINUTE;
  const plan = ([first, last]: VehicleData['weekday']): { first: number; trips: number } => ({ first: msOfDay(first), trips: Math.floor((msOfDay(last) - msOfDay(first)) / headway) + 1 });
  const plans = { weekday: plan(data.weekday), weekend: plan(data.weekend) };
  const planOf = (day: number): typeof plans.weekday => plans[dayKindOf(day)];
  return {
    offsets,
    timeAt: (day, trip, stop) => day * DAY + planOf(day).first + trip * headway + offsets[stop]!,
    nextTrip: (day, stop, after) => {
      const { first, trips } = planOf(day);
      const trip = Math.max(0, Math.floor((after - day * DAY - first - offsets[stop]!) / headway) + 1);
      return trip < trips ? trip : undefined;
    },
    following: (day, trip) => (trip + 1 < planOf(day).trips ? { day, trip: trip + 1 } : { day: day + 1, trip: 0 }),
    endsBeforeMidnight: [plans.weekday, plans.weekend].every(({ first, trips }) => first + (trips - 1) * headway + offsets.at(-1)! < DAY),
  };
}
