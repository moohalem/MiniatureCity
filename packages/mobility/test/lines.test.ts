import { DAY, HOUR, MINUTE, SimClock, simTime, unwrap, type DayOfWeek, type Duration } from '@cityscape/kernel';
import { createWorld, type WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { busSchema } from '../src/index.js';
import { createLines, createTimetable, transportSchema, type VehicleData } from '../src/lines.js';
import { createRoutes } from '../src/route.js';
import { createWays } from '../src/ways.js';

const clock = (day: number, hour: number, minute = 0): number => day * DAY + hour * HOUR + minute * MINUTE;

/** 10 metres per second, so 100 s for each kilometre, and 10 s at each stop. */
const bus: VehicleData = { weekday: ['06:00', '06:25'], weekend: ['08:00', '08:00'], headway: 10, capacity: 2, speed: 36, dwell: 10 };

/**
 * The bus drives 0, 1, 2, 3 and never from 3 to 0. Node 4 is between them, and node 5 halfway between 0 and 1.
 *
 *     3 ───────────── 2
 *     4               │      1000 × 100 m
 *     0 ───── 5 ───── 1
 */
const NODES: [number, number][] = [[0, 0], [1000, 0], [1000, 100], [0, 100], [0, 60], [500, 0]];
const world: WorldView = unwrap(
  createWorld({
    nodes: NODES.map(([x, y]) => ({ x, y })),
    edges: [[0, 5], [5, 1], [1, 2], [2, 3], [3, 4], [4, 0]].map(([a, b]) => ({ a: a!, b: b! })),
    facilities: [],
    lines: [{ kind: 'bus', path: [0, 1, 2, 3].map((n) => ({ x: NODES[n]![0], y: NODES[n]![1] })), stops: [0, 1, 2, 3].map((n) => ({ at: n, node: n })) }],
  }),
);
const timetable = (data: Partial<VehicleData> = {}, start: DayOfWeek = 0, holidays: number[] = []) => {
  const calendar = new SimClock(simTime(0), start, holidays);
  return createTimetable({ ...bus, ...data }, world, 0, (day) => calendar.dayKindOf(day));
};

describe('busSchema', () => {
  /** Where the problems are. */
  const problems = (change: Record<string, unknown>): string[] => {
    const r = busSchema.safeParse({ ...bus, ...change });
    return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
  };

  it('accepts the data and converts nothing', () => {
    expect(busSchema.parse(bus)).toEqual(bus);
    expect(problems({ dwell: 0 })).toEqual([]);
  });

  it('refuses a last departure before the first, and numbers that are not whole or too small', () => {
    expect(problems({ weekend: ['08:00', '07:59'] })).toEqual(['weekend']);
    for (const field of ['headway', 'capacity', 'speed']) for (const wrong of [0, 1.5]) expect(problems({ [field]: wrong })).toEqual([field]);
    for (const wrong of [-1, 0.5]) expect(problems({ dwell: wrong })).toEqual(['dwell']);
  });
});

describe('the timetable', () => {
  it('reaches each stop after the dwell and the drive, in whole seconds rounded up', () => {
    expect(timetable().offsets).toEqual([0, 110_000, 130_000, 240_000]);
    expect(timetable({ speed: 35 }).offsets).toEqual([0, 113_000, 134_000, 247_000]);
  });

  it('counts on a wait at each crossing up to the stop, for a bus and not for a train', () => {
    // A street ends at the nodes 0, 1 and 3. The stop 2 is within a street.
    const streets = [{ nodes: [0, 4, 1], main: true }, { nodes: [1, 2, 3], main: false }];
    const nodes = [0, 1, 2, 3, 5].map((n) => ({ x: NODES[n]![0], y: NODES[n]![1] }));
    const [asBus, asTrain] = (['bus', 'train'] as const).map((kind) => {
      const lines = [{ kind, path: [0, 4, 1, 2, 3].map((node) => ({ ...nodes[node]!, node })), stops: [0, 1, 2, 3].map((node) => ({ at: node === 0 ? 0 : node + 1, node })) }];
      const other = unwrap(createWorld({ nodes, edges: [[0, 4], [4, 1], [1, 2], [2, 3]].map(([a, b]) => ({ a: a!, b: b! })), facilities: [], streets, lines }));
      return createTimetable(bus, other, 0, () => 'weekday', 15).offsets;
    });
    expect(asBus).toEqual([0, 125_000, 145_000, 270_000]);
    expect(asTrain).toEqual([0, 110_000, 130_000, 240_000]);
  });

  it('has trips from the first to the last departure, and goes on the next day', () => {
    const t = timetable();
    expect(t.timeAt(0, 2, 1)).toBe(clock(0, 6, 20) + 110_000);
    // 06:30 would be after the last departure at 06:25.
    expect([t.following(0, 1), t.following(0, 2)]).toEqual([{ day: 0, trip: 2 }, { day: 1, trip: 0 }]);
    expect([t.timeAt(4, 0, 0), t.timeAt(5, 0, 0), t.timeAt(7, 0, 0)]).toEqual([clock(4, 6), clock(5, 8), clock(7, 6)]);
    expect(t.following(5, 0)).toEqual({ day: 6, trip: 0 });
    expect(timetable({}, 5).timeAt(0, 0, 0)).toBe(clock(0, 8));
    // A holiday has the timetable of the weekend.
    expect([2, 3, 4].map((day) => timetable({}, 0, [3]).timeAt(day, 0, 0))).toEqual([clock(2, 6), clock(3, 8), clock(4, 6)]);
  });

  it('knows the first trip that comes later than some moment, on the same day', () => {
    const t = timetable();
    const at = clock(0, 6, 10) + 110_000;
    expect([clock(0, 0), at - 1, at, clock(0, 6, 20) + 109_999, clock(0, 6, 20) + 110_000].map((after) => t.nextTrip(0, 1, after))).toEqual([0, 1, 2, 2, undefined]);
  });

  it('must end before midnight', () => {
    expect(['23:55', '23:56'].map((last) => timetable({ weekend: ['23:55', last], headway: 1 }).endsBeforeMidnight)).toEqual([true, false]);
    expect(timetable({ weekday: ['23:56', '23:56'] }).endsBeforeMidnight).toBe(false);
  });
});

describe('the best ride', () => {
  const ride = (from: number, to: number, now: number) => createWays(createLines(world, { mustSave: 0, bus }, (day) => new SimClock().dayKindOf(day)), createRoutes(world))([from], [to], now);

  it('is not always from the nearest stop, and never against the direction', () => {
    // Stop 3 is nearer, but it is the last one. 45 s of walking, 110 s on the bus, and 1 s at the end.
    expect(ride(4, 1, clock(0, 6) - 100_000)).toEqual({ line: 0, board: 0, alight: 1, time: 211_000 });
    // From stop 1 back to stop 0: around by stop 3, and 100 m on foot.
    expect(ride(1, 0, clock(0, 6))).toMatchObject({ board: 1, alight: 3 });
  });

  it('takes a bus that comes later than the traveller, not at the same time', () => {
    const waits = (now: number): number => ride(0, 2, now)!.time;
    expect(waits(clock(0, 6) - 1001)).toBe(1001 + 131_000);
    expect(waits(clock(0, 6) - 1000)).toBe(1000 + 600_000 + 131_000);
  });

  it('leaves time for the walk to the stop: people want to be there earlier', () => {
    const early = createWays(createLines(world, { mustSave: 0, bus }, () => 'weekday'), createRoutes(world), (metres) => (2 * Math.ceil(metres) * 1000) as Duration, 60_000);
    // 60 m take two minutes, and with one more, the bus of 06:10 is too early for who has less.
    expect(early([4], [2], clock(0, 6, 10) - 180_000)).toMatchObject({ board: 0, time: 180_000 + 600_000 + 130_000 });
    expect(early([4], [2], clock(0, 6, 10) - 181_000)).toMatchObject({ board: 0, time: 181_000 + 130_000 });
  });

  it('does not exist after the last trip', () => {
    expect(ride(0, 2, clock(0, 6, 20) - 1001)).toBeDefined();
    expect(ride(0, 1, clock(0, 6, 20))).toBeUndefined();
    // The walk to the stop ends after midnight. The first bus of the next day does not count.
    expect(ride(5, 2, clock(1, 0) - 1000)).toBeUndefined();
  });

  it('prefers the shorter walk among equal arrivals, then the lower stops', () => {
    expect(ride(1, 2, clock(0, 3))).toMatchObject({ board: 1 });
    // Node 5 is 500 m from both stops, and there is time for either.
    expect(ride(5, 2, clock(0, 3))).toMatchObject({ board: 0, alight: 2 });
  });
});

it('the numbers of a size are there once, and a train needs its own', () => {
  const row = { size: 'city', mustSave: 5, stairs: 60, bus, train: bus };
  expect(transportSchema.safeParse([row, { ...row, size: 'town' }]).success).toBe(true);
  expect(transportSchema.safeParse([row, row]).success).toBe(false);
  expect(transportSchema.safeParse([{ ...row, mustSave: -1 }]).success).toBe(false);
  const nodes = [{ x: 0, y: 0 }, { x: 900, y: 0 }];
  const rails = unwrap(createWorld({ nodes, edges: [{ a: 0, b: 1 }], facilities: [], lines: [{ kind: 'train', path: nodes, stops: [{ at: 0, node: 0 }, { at: 1, node: 1 }] }] }));
  expect(() => createLines(rails, { mustSave: 0, bus }, () => 'weekday')).toThrow('no numbers for the train of line 0');
  expect(createLines(rails, { mustSave: 0, bus, train: { ...bus, speed: 72 } }, () => 'weekday')[0]!.timetable.offsets).toEqual([0, 55_000]);
});
