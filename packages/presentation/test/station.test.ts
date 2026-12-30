/** The stations of the train and the way to their platforms (PHASE_7_PLAN.md §5.3), at one crossing of two streets. */
import { describe, expect, it } from 'vitest';
import { besides, distanceTo, type Point, type Strip } from '../src/geometry.js';
import { Motion } from '../src/motion.js';
import { stationShapes } from '../src/station-shape.js';
import { baysNear, footprintOf, onStair, RUN, solidsOf, solidsOfPlatforms, solidsOfStair, TOP, touches } from '../src/station.js';
import { PAVEMENT_WIDTH, ROAD_WIDTH } from '../src/style.js';
import { buildTrack } from '../src/track.js';
import type { CityPlan, Design, House, State, Station } from '../src/types.js';

const [west, east, south, north, middle] = [{ x: -150, y: 0 }, { x: 150, y: 0 }, { x: 0, y: -150 }, { x: 0, y: 150 }, { x: 0, y: 0 }];
const [far, wide, narrow] = [9, ROAD_WIDTH.main / 2 + 1.5, ROAD_WIDTH.other / 2 + 1.5];
const zebra = (a: Point, b: Point): { zebra: readonly [Point, Point] } => ({ zebra: [a, b] });
const plan: CityPlan = {
  footways: [],
  facilities: [],
  lots: [],
  streets: [{ path: [west, middle], main: true }, { path: [middle, east], main: true }, { path: [south, middle], main: false }, { path: [middle, north], main: false }],
  lines: [{ kind: 'train', path: [west, middle, east, middle, west], stops: [middle, middle] }],
  busStops: [],
  crossings: [{ streets: [zebra({ x: -far, y: -wide }, { x: -far, y: wide }), zebra({ x: far, y: -wide }, { x: far, y: wide }), zebra({ x: -narrow, y: -far }, { x: narrow, y: -far }), zebra({ x: -narrow, y: far }, { x: narrow, y: far })] }],
};
const roads: Strip[] = plan.streets.flatMap(({ path: [a, b], main }) => [{ a: a!, b: b!, reach: ROAD_WIDTH[main ? 'main' : 'other'] / 2 }]);
const zebras = plan.crossings[0]!.streets.flatMap((street) => street.zebra);
const house = (x: number, y: number): House => ({ x, y, angle: 0, width: 14, depth: 12, facility: 0, type: 'house', floors: 4, pitched: true });
const stationOf = (design: Design, houses: readonly House[] = [], lines = plan.lines, busStops = plan.busStops) => buildTrack({ ...plan, lines, busStops }, { roads, houses, parking: [], zebras }, design).stations;
/** Buildings in the two corners in the north. */
const corners = [house(-22, 26), house(22, 26)];

describe('a station', () => {
  it('has stairs on a pavement for both platforms, and touches no building', () => {
    const [station] = stationOf('brick', corners);
    expect(station!.stairs.map(({ side }) => side).sort()).toEqual([-1, 1]);
    for (const stair of station!.stairs) {
      for (let down = -1; down <= RUN; down++) {
        const free = Math.min(...roads.map((road) => distanceTo(road, onStair(stair, down, 0)) - road.reach));
        expect(free).toBeGreaterThan(0);
        expect(free).toBeLessThan(PAVEMENT_WIDTH);
      }
      expect(zebras.every((p) => besides(footprintOf(stair), p) > 0)).toBe(true);
    }
    const parts = [...solidsOfPlatforms(station!), ...station!.stairs.flatMap((stair) => solidsOfStair(station!, stair))];
    expect(corners.flatMap(solidsOf).some((solid) => parts.some((part) => touches(part, solid)))).toBe(false);
    expect(station!.pillars.length).toBeGreaterThanOrEqual(2);
  });

  it('has no stairs where a bus stands at its stop, on any side of the crossing', () => {
    const bus = (from: Point, to: Point): CityPlan['lines'][number] => ({ kind: 'bus', path: [from, middle, to, middle, from], stops: [middle, middle] });
    /** 10 m behind the zebra crossing, on the pavement on the right. */
    const stopsOf = (line: number, ends: readonly Point[]): CityPlan['busStops'] =>
      ends.map((end, stop) => {
        const [x, y] = [end.x / 150, end.y / 150];
        const right = y === 0 ? wide : narrow;
        return { x: x * 19 + y * right, y: y * 19 - x * right, angle: Math.atan2(y, x), calls: [{ line, stop }] };
      });
    let moved = 0;
    for (const [from, to] of [[west, east], [south, north], [west, north], [south, east]] as const) {
      const line = bus(from, to);
      const bays = baysNear(middle, { lines: [line], busStops: stopsOf(0, [to, from]) }, roads);
      // 27 m on each of the two sides, over the kerb but not further than the middle of the pavement.
      expect(bays).toHaveLength(54);
      const gaps = bays.flatMap(({ corners }) => corners).map((p) => Math.min(...roads.map((road) => distanceTo(road, p) - road.reach)));
      expect(Math.max(...gaps)).toBeCloseTo(0.9);
      const touchBays = (station: Station): boolean => station.stairs.some((stair) => solidsOfStair(station, stair).some((part) => bays.some((bay) => touches(part, bay))));
      moved += Number(touchBays(stationOf('glass', corners)[0]!));
      const [station] = stationOf('glass', corners, [...plan.lines, line], stopsOf(1, [to, from]));
      expect(station!.stairs.length).toBeGreaterThan(0);
      expect(touchBays(station!)).toBe(false);
    }
    // Without the bus, stairs would be there.
    expect(moved).toBeGreaterThan(0);
  });

  it('finds the bay of a bus that turned off into another street before it came back to its stop', () => {
    const line = { kind: 'bus' as const, path: [west, middle, { x: 100, y: 90 }, middle, east, middle, west], stops: [middle] };
    const bays = baysNear(middle, { lines: [line], busStops: [{ x: 20, y: -wide, angle: 0, calls: [{ line: 0, stop: 0 }] }] }, roads);
    expect(bays.flatMap(({ corners }) => corners).every(({ x, y }) => x > 5 && y < 0)).toBe(true);
  });

  it.each(['glass', 'brick', 'garden'] as const)('is drawn in %s, on the ground and around its platforms, also with a bridge over the track', (design) => {
    const [station] = stationOf(design);
    const plain = stationShapes([station!]);
    const [left] = station!.stairs;
    const { solid, glass, lights } = stationShapes([{ ...station!, stairs: [left!], bridge: 1 }]);
    expect(glass !== undefined).toBe(design === 'glass');
    expect(lights.length).toBeGreaterThan(0);
    for (const shape of [plain.solid, solid, ...(glass === undefined ? [] : [glass])]) {
      const { position, normal } = shape.attributes;
      expect(position!.count).toBeGreaterThan(100);
      for (const numbers of [position!, normal!]) expect(Array.from(numbers.array).every(Number.isFinite)).toBe(true);
      shape.computeBoundingBox();
      const { min, max } = shape.boundingBox!;
      expect(min.y).toBeGreaterThan(-1);
      expect(max.y).toBeGreaterThan(TOP);
      expect(max.y).toBeLessThan(TOP + 12);
      expect(Math.max(-min.x, max.x)).toBeLessThan(45);
    }
  });
});

describe('people at a station', () => {
  const MINUTE = 60_000;
  /** Where the simulation has everybody who waits for the train: on the pavement, not far from the crossing. */
  const place = { x: -14, y: wide };
  const person = (id: number, from: number) => ({ kind: 'person', id, from }) as const;
  const start = { x: -80, y: wide };
  const begins = 20_000 + (66 / 1.4) * 1000;
  /** They come along the street, take a minute for the stairs, and wait. Somebody else comes with the first one. Later they give up and go away. */
  const states: State[] = [
    { ...person(1, 20_000), does: 'moves', line: [start.x, start.y, 20_000, place.x, place.y, begins, place.x, place.y, begins + MINUTE] },
    { ...person(2, 20_000), does: 'comes along', with: { kind: 'person', id: 1 } },
    { ...person(1, begins + MINUTE), does: 'waits', x: place.x, y: place.y, at: { line: 0, stop: 0 } },
    { ...person(1, begins + 2 * MINUTE), does: 'moves', line: [place.x, place.y, begins + 2 * MINUTE, place.x, place.y, begins + 3 * MINUTE, start.x, start.y, begins + 3 * MINUTE + 47_000] },
  ];

  // Far away, they change from one side of their line to the other at once at a corner.
  it.each([['near', 0, 0.45], ['far from', 5000, 1]])('climb to the platform, wait there and come back without a jump, %s the camera', (_, away, most) => {
    const motion = new Motion(plan, [], [], stationOf('brick', corners));
    motion.look({ x: away, y: away, reach: 150 });
    motion.hear({ now: 0, complete: true, states }, 0);
    const seen = { up: 0, above: 0, down: 0 };
    let before = new Map<number, { x: number; y: number; up: number }>();
    for (let time = 0; time <= begins + 3 * MINUTE + 40_000; time += 50) {
      motion.moveTo(time);
      const now = new Map<number, { x: number; y: number; up: number }>();
      for (const id of [1, 2]) {
        const mover = motion.get('person', id);
        if (mover === undefined) continue;
        const { x, y, up } = mover;
        now.set(id, { x, y, up });
        const last = before.get(id);
        if (last !== undefined && time > 20_100) expect(Math.hypot(x - last.x, y - last.y, up - last.up), `person ${id} at ${time}`).toBeLessThan(most);
        if (up === TOP) seen.above++;
        else if (up > 0) seen[time < begins + 1.5 * MINUTE ? 'up' : 'down']++;
      }
      before = now;
    }
    expect(Math.min(seen.up, seen.above, seen.down)).toBeGreaterThan(100);
    // At the end, they are back on the street.
    expect(motion.get('person', 1)!.up).toBe(0);
    expect(motion.get('person', 1)!.isAtTrain).toBe(false);
  });

  it('stand next to each other on the platform, everybody in a place of their own', () => {
    const motion = new Motion(plan, [], [], stationOf('garden'));
    const crowd = Array.from({ length: 150 }, (_, id): State => ({ ...person(id, 0), does: 'waits', x: place.x, y: place.y, at: { line: 0, stop: 0 } }));
    motion.hear({ now: 0, complete: true, states: crowd }, 0);
    for (let time = 0; time <= 1000; time += 50) motion.moveTo(time);
    const all = [...motion.all()];
    expect(all).toHaveLength(150);
    for (const a of all) {
      expect(a.up).toBe(TOP);
      for (const b of all) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.4);
    }
  });
});
