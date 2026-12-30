/** Crossings with lights, lanes and pavements, in a world that fits on a sheet of paper (PHASE_6_PLAN.md §5.1 and §5.2). */
import { unwrap } from '@cityscape/kernel';
import { createWorld } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { createDrives } from '../src/drive.js';
import { armTo, createJunctions, createLights, streetsSchema } from '../src/junctions.js';
import { atTime, createPavement, stopBeside } from '../src/pavement.js';
import { createTraffic, lineLength, onTheRight, placesOf, type Moving } from '../src/traffic.js';

/**
 *            2 ───── 5      The main street goes from 3 through 0 to 1. All streets are 100 m long.
 *            │       │      Only the node 0 has lights. At 1, 2 and 5, two streets meet in a corner.
 *     3 ════ 0 ═════ 1
 *            │
 *            4
 */
const world = unwrap(
  createWorld({
    nodes: [[0, 0], [100, 0], [0, 100], [-100, 0], [0, -100], [100, 100]].map(([x, y]) => ({ x: x!, y: y! })),
    edges: [[3, 0], [0, 1], [0, 2], [0, 4], [1, 5], [2, 5]].map(([a, b]) => ({ a: a!, b: b! })),
    facilities: [],
    streets: [[3, 0, true], [0, 1, true], [0, 2, false], [0, 4, false], [1, 5, false], [2, 5, false]].map(([a, b, main]) => ({ nodes: [a as number, b as number], main: main as boolean })),
  }),
);
const DATA = {
  road: { mainStreet: 13, otherStreets: 7 },
  pavement: 3,
  lanes: { mainStreet: 2, otherStreets: 1 },
  gap: 2,
  lights: { cycle: 50, clear: 3, walk: 15 },
  stops: { behind: 10, further: 11 },
  expected: { walk: 1.5, drive: 2, bus: 15, early: 60 },
};
const data = streetsSchema.parse(DATA);
const junctions = createJunctions(world, data);
const lights = createLights(data);
const SECOND = 1000;
const [EAST, NORTH, WEST, SOUTH] = [1, 2, 3, 4];

it('the section of the pack needs time for green', () => {
  expect(streetsSchema.safeParse({ ...DATA, lights: { cycle: 21, clear: 3, walk: 15 } }).success).toBe(false);
  expect(streetsSchema.safeParse({ ...DATA, lights: { cycle: 22, clear: 3, walk: 15 } }).success).toBe(true);
});

describe('a crossing', () => {
  it('has lights where at least three streets meet, and a zebra crossing on each of them behind the corners', () => {
    expect(junctions.map(({ hasLights }) => hasLights)).toEqual([true, false, false, false, false, false]);
    const { arms, corners } = junctions[0]!;
    expect(arms.map(({ to }) => to)).toEqual([EAST, NORTH, WEST, SOUTH]);
    expect(corners.map(({ x, y }) => [x, y])).toEqual([[5, 8], [-5, 8], [-5, -8], [5, -8]].map(([x, y]) => [expect.closeTo(x!, 9), expect.closeTo(y!, 9)]));
    // The road of the other street is 3.5 m to each side, and its pavement 1.5 m more to the middle. Cars stop before the zebra crossing.
    expect(arms.map(({ zebra, stopLine, phase }) => [zebra, stopLine, phase])).toEqual([[5, 6.5, 0], [8, 9.5, 1], [5, 6.5, 0], [8, 9.5, 1]].map((n) => n.map((v) => expect.closeTo(v, 9))));
    expect([arms[0]!.left, arms[0]!.right]).toEqual([{ x: 5, y: 8 }, { x: 5, y: -8 }].map(({ x, y }) => ({ x: expect.closeTo(x, 9), y: expect.closeTo(y, 9) })));
    expect(() => armTo(junctions[0]!, 5)).toThrow('no street to node 5');
  });

  /** A bus line from the west goes over the crossing, stops behind it and goes on to the end of a street that bends at a door `door` metres behind the crossing. */
  const withStop = (door: number, degrees: number, lines = 1) => {
    const at = (far: number): { x: number; y: number } => ({ x: door + far * Math.cos((degrees * Math.PI) / 180), y: far * Math.sin((degrees * Math.PI) / 180) });
    const nodes = [{ x: -100, y: 0 }, { x: 0, y: 0 }, { x: door, y: 0 }, at(100), { x: 0, y: 100 }];
    const path = [0, 1, 2, 3, 2, 1, 0].map((node) => ({ ...nodes[node]!, node }));
    const bent = unwrap(
      createWorld({
        nodes,
        edges: [[0, 1], [1, 2], [2, 3], [1, 4]].map(([a, b]) => ({ a: a!, b: b! })),
        facilities: [],
        streets: [[0, 1], [1, 2, 3], [1, 4]].map((nodes) => ({ nodes, main: false })),
        lines: Array.from({ length: lines }, () => ({ kind: 'bus' as const, path, stops: [0, 1, 3].map((at) => ({ at, node: at })) })),
      }),
    );
    const crossing = createJunctions(bent, data)[1]!;
    return { bent, at, crossing, arm: crossing.arms[armTo(crossing, 2)]! };
  };

  it('has a stop 10 m behind the zebra crossing, also beyond a door, and 11 m further on for several lines', () => {
    for (const [door, through] of [[11, [{ x: 11, y: 0 }]], [60, []]] as const) {
      const { arm } = withStop(door, 0);
      expect([arm.zebra, arm.bay, arm.stand]).toEqual([5, 15, { place: { x: 15, y: 0 }, x: 1, y: 0, through }]);
      expect(withStop(door, 0, 2).arm.bay).toBe(26);
    }
  });

  it.each([1, 2, 3, 4, 5, 10])('has a stop on the street behind a bend of %i degrees, and before a sharper one', (degrees) => {
    const { arm, at } = withStop(11, degrees, 2);
    const { x, y } = at(15);
    expect(arm.bay).toBe(26);
    expect(arm.stand.place).toEqual({ x: expect.closeTo(x, 9), y: expect.closeTo(y, 9) });
    expect(withStop(11, 11, 2).arm.stand.place.x).toBeCloseTo(11, 9);
  });

  it('nobody walks to a door behind the stop and back', () => {
    const { bent } = withStop(11, 0);
    const all = createJunctions(bent, data);
    const way = createPavement(bent, all, lights);
    const stop = stopBeside(bent, all[1]!, 0, 1);
    const east = { x: 111, y: -8 };
    const xs = (points: readonly number[]): number[] => points.filter((_, i) => i % 3 === 0);
    // From the end of the street to the stop, and from the stop there.
    expect(xs(way([3, 2, 1], east, stop, 0)).every((x, i, all) => i === 0 || x <= all[i - 1]!)).toBe(true);
    expect(xs(way([1, 2, 3], stop, east, 0)).every((x, i, all) => i === 0 || x >= all[i - 1]!)).toBe(true);
    // To the door itself, they walk back.
    expect(xs(way([1, 2], stop, { x: 11, y: -8 }, 0)).at(-1)).toBe(11);
  });

  it('has a fixed program: one direction, the other one, and then everybody on foot', () => {
    const changes: [number, unknown][] = [];
    for (let time = 0; time < 100 * SECOND; time += 500) if (lights.at(0, time) !== changes.at(-1)?.[1]) changes.push([time / SECOND, lights.at(0, time)]);
    expect(changes).toEqual([0, 50].flatMap((t) => [[t, 0], [t + 14.5, 'nobody'], [t + 17.5, 1], [t + 32, 'nobody'], [t + 35, 'walk']]));
    // At another crossing, it begins at another moment.
    expect(lights.at(1, 0)).not.toBe(lights.at(2, 40 * SECOND - 7919));
    expect([0, 14_499, 14_500, 49_999].map((time) => lights.green(0, 0, time))).toEqual([0, 14_499, 50_000, 50_000]);
    expect([0, 17_500, 32_000].map((time) => lights.green(0, 1, time))).toEqual([17_500, 17_500, 67_500]);
    // Who needs 5 seconds to the other side begins at 45 at the latest.
    expect([0, 35_000, 44_999, 45_000].map((time) => lights.walk(0, time, 5 * SECOND))).toEqual([35_000, 35_000, 44_999, 85_000]);
  });
});

describe('cars at a crossing', () => {
  const start = () => {
    const free = new Map<number, number>();
    return createTraffic(world, createDrives(world, { mainStreet: 50, otherStreets: 30 }), junctions, lights, data, { get: (line) => free.get(line) ?? 0, set: (line, time) => void free.set(line, time) });
  };

  it('pass at green, two seconds after the one before them in their lane', () => {
    const { pass, lineCount } = start();
    expect(lineCount).toBe(12);
    // Two lanes on the main street. After its green, everybody waits for the next one.
    expect([0, 0, 0, 0, 13_000, 14_000, 14_000, 14_000].map((now) => pass(WEST, 0, EAST, now))).toEqual([0, 1000, 2000, 3000, 13_000, 14_000, 50_000, 51_000]);
    // One lane on the other streets, which have green later.
    expect([20_000, 20_000, 20_000].map((now) => pass(NORTH, 0, SOUTH, now))).toEqual([20_000, 22_000, 24_000]);
    // The other way, there is a line of its own.
    expect(pass(EAST, 0, WEST, 0)).toBe(0);
  });

  it('that turn left wait for those who come the other way, and those let the next ones through', () => {
    const { pass } = start();
    expect([0, 0, 0].map((now) => pass(EAST, 0, WEST, now))).toEqual([0, 1000, 2000]);
    // To the right, and then to the left.
    expect(pass(WEST, 0, SOUTH, 0)).toBe(0);
    expect(pass(WEST, 0, NORTH, 0)).toBe(3000);
    expect(pass(EAST, 0, WEST, 0)).toBe(4000);
    // Nobody overtakes the one who waited.
    expect(pass(WEST, 0, EAST, 0)).toBe(4000);
  });

  it('do not wait at a corner, except for each other', () => {
    const { pass } = start();
    expect([40_000, 40_000, 40_000].map((now) => pass(5, 1, 0, now))).toEqual([40_000, 42_000, 44_000]);
  });

  it('stand behind the zebra crossing, and those that come stop behind them in the order in which they come', () => {
    const { lineAt, way } = start();
    const main = lineAt(WEST, 0);
    expect([main.lanes, main.way]).toEqual([2, [{ x: -100, y: 0 }, { x: -6.5, y: expect.closeTo(0, 9) }]]);
    const drives = way(WEST, WEST, 0);
    const waits = (since: number): Moving => ({ waitsIn: main, since });
    const places = placesOf([waits(3), waits(1), waits(2), { way: drives, part: 1, joins: main, at: 9 }, { way: drives, part: 1, joins: main, at: 8 }, { way: drives, part: 0.1, joins: main, at: 10 }]);
    // Two lanes, 2 and 5 m from the middle, on the right. The fourth one is the first that comes.
    const near = (x: number, y: number): unknown => ({ x: expect.closeTo(x, 9), y: expect.closeTo(y, 9) });
    expect(places).toEqual([near(-14, -2), near(-6.5, -2), near(-6.5, -5), near(-21.5, -2), near(-14, -2), near(-90.65, -2)]);
    // Around the corner, the way begins where it waited, and it ends at a building.
    expect(way(WEST, 0, NORTH)[0]).toEqual({ x: -6.5, y: expect.closeTo(0, 9) });
    expect(way(NORTH, NORTH, NORTH)).toEqual([{ x: 0, y: 100 }]);
  });

  it('are two metres to the right of the middle of the street, also around a corner', () => {
    const points = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 300 }];
    const at = (metres: number): number[] => Object.values(onTheRight(points, metres));
    expect(lineLength(points)).toBe(600);
    expect([at(0), at(100), at(300), at(400), at(600), at(700)]).toEqual([[0, -2], [100, -2], [300, -2], [302, 100], [302, 300], [302, 300]]);
    // A drive between two buildings with the same entrance.
    expect(Object.values(onTheRight([points[0]!], 0))).toEqual([0, 0]);
  });
});

describe('a walk', () => {
  const pavement = createPavement(world, junctions, lights);
  /** The points without the times, and the times at which they wait. */
  const walk = (...args: Parameters<typeof pavement>) => {
    const points = pavement(...args);
    const at = Array.from({ length: points.length / 3 }, (_, i) => [Math.round(points[3 * i]! * 10) / 10, Math.round(points[3 * i + 1]! * 10) / 10, points[3 * i + 2]!] as const);
    return { points, at, places: at.map(([x, y]) => `${x},${y}`).filter((p, i, all) => p !== all[i - 1]) };
  };
  const [westNorth, westSouth, eastNorth, eastSouth] = [{ x: -60, y: 15 }, { x: -60, y: -15 }, { x: 60, y: 15 }, { x: 60, y: -15 }];

  it('goes straight across to a door in the same place, and from a door to the pavement of its side', () => {
    expect(walk([0], { x: 10, y: 0 }, { x: 10, y: 27 }, 5).at).toEqual([[10, 0, 5], [10, 27, 20_005]]);
    // Along the north side of the main street: one zebra crossing, over the street to the north.
    expect(walk([3, 0, 1], westNorth, eastNorth, 0).places).toEqual(['-60,15', '-100,8', '-5,8', '5,8', '100,8', '60,15']);
  });

  it('changes the side at the lights, with as few zebra crossings as possible, and waits for its green', () => {
    const { at, places, points } = walk([3, 0, 1], westSouth, eastNorth, 0);
    expect(places).toHaveLength(7);
    // They cross twice, both times on a zebra crossing while everybody on foot has green.
    let crossings = 0;
    for (let i = 1; i < at.length; i++) {
      const [[x, y, from], [toX, toY, to]] = [at[i - 1]!, at[i]!];
      const isOnRoad = (Math.abs(y) < 9 && y !== toY && Math.abs(x) < 20) || (Math.abs(x) < 9 && x !== toX && Math.abs(x + toX) < 1);
      if (!isOnRoad || (x === toX && y === toY)) continue;
      crossings += 1;
      expect([lights.at(0, from), lights.at(0, to - 1)]).toEqual(['walk', 'walk']);
    }
    expect(crossings).toBe(2);
    // Nobody is faster than on foot, and `atTime` is on this line.
    expect(atTime(points, points.at(-1)! + 1)).toEqual(eastNorth);
    expect(atTime(points, 0)).toEqual(westSouth);
    // Somebody who changes at a stop has only one point.
    expect(atTime(points.slice(0, 3), 7)).toEqual(westSouth);
    for (let time = 0; time < points.at(-1)!; time += SECOND) {
      const [a, b] = [atTime(points, time), atTime(points, time + SECOND)];
      expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1.3501);
    }
  });

  it('begins and ends at a stop on the right side of its street', () => {
    const stop = { x: 15, y: -8, arm: 1 };
    // Away from the crossing on the same side: no zebra crossing.
    expect(walk([0, 1], stop, eastSouth, 0).places).toEqual(['15,-8', '100,-8', '60,-15']);
    expect(walk([1, 0], eastSouth, stop, 0).places).toEqual(['60,-15', '100,-8', '15,-8']);
    // Between two crossings, nobody goes from a stop straight to the other side: first along the pavement, and then across to the door.
    expect(walk([0, 1], stop, eastNorth, 0).places).toEqual(['15,-8', '100,-8', '60,15']);
    expect(walk([1, 0], eastNorth, stop, 0).places).toEqual(['60,15', '100,-8', '15,-8']);
    // To the stop on the other side of the same street, over the zebra crossing behind it.
    expect(walk([1, 0], { x: 85, y: 8, arm: 0 }, stop, 0).places).toEqual(['85,8', '5,8', '5,-8', '15,-8']);
    // From the other side of the crossing, over one.
    expect(walk([3, 0], westSouth, stop, 0).places).toEqual(['-60,-15', '-100,-8', '-5,-8', '5,-8', '15,-8']);
  });
});
