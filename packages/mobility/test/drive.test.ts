import { unwrap } from '@cityscape/kernel';
import { createWorld } from '@cityscape/world';
import { expect, it } from 'vitest';
import { createDrives, onTheRight } from '../src/drive.js';

/**
 *     3 ─ 5 ─ 4      Crossings are the nodes 0, 2, 3 and 4, a square with sides of 300 m. Node 1 is on the way
 *     │       │      from 0 to 2, and node 5 on the way from 3 to 4, which is the main street.
 *     0 ─ 1 ─ 2
 */
const world = unwrap(
  createWorld({
    nodes: [[0, 0], [150, 0], [300, 0], [0, 300], [300, 300], [150, 300]].map(([x, y]) => ({ x: x!, y: y! })),
    edges: [[0, 1], [1, 2], [2, 4], [4, 5], [5, 3], [3, 0]].map(([a, b]) => ({ a: a!, b: b! })),
    facilities: [],
    streets: [{ nodes: [0, 1, 2], main: false }, { nodes: [2, 4], main: false }, { nodes: [3, 5, 4], main: true }, { nodes: [3, 0], main: false }],
  }),
);

const SPEEDS = { mainStreet: 50, otherStreets: 30 };

it('counts only crossings, and cars are faster on the main street', () => {
  const drives = createDrives(world, SPEEDS);
  expect(drives.crossings).toEqual([0, 2, 3, 4]);
  expect([0, 1, 2, 5].map((node) => drives.crossingAt(node))).toEqual([0, undefined, 1, undefined]);
  // 300 m take 36 s at 30 km/h, and 21.6 s at 50 km/h.
  expect([drives.time(0, 0), drives.time(0, 2), drives.time(3, 4), drives.time(0, 4), drives.time(4, 0)]).toEqual([0, 36_000, 21_600, 57_600, 57_600]);
  expect([drives.next(0, 4), drives.next(4, 0), drives.next(3, 0)]).toMatchObject([{ node: 3, time: 36_000 }, { node: 3, time: 21_600 }, { node: 0, time: 36_000 }]);
});

it('begins and ends inside a street: at the nearer crossing of the way, or without any on the same street', () => {
  const drives = createDrives(world, SPEEDS);
  expect([drives.time(1, 5), drives.time(5, 1)]).toEqual([18_000 + 36_000 + 10_800, 64_800]);
  expect([drives.next(1, 5), drives.next(0, 5), drives.next(3, 5)]).toMatchObject([{ node: 0, time: 18_000 }, { node: 3, time: 36_000 }, { node: 5, time: 10_800 }]);
  expect(drives.next(0, 1)).toMatchObject({ node: 1, time: 18_000 });
  expect([drives.along(1, 0), drives.along(3, 5), drives.streetTo(1, 2), drives.streetTo(1, 0), drives.streetTo(4, 3)]).toEqual([[1, 0], [3, 5], [0, 1, 2], [2, 1, 0], [4, 5, 3]]);
});

it('takes the crossing with the lower number where two ways are equally fast, in both directions', () => {
  const drives = createDrives(world, { mainStreet: 30, otherStreets: 30 });
  expect([drives.next(0, 4), drives.next(4, 0), drives.next(2, 3), drives.next(3, 2), drives.next(1, 5), drives.next(5, 1)].map(({ node }) => node)).toEqual([2, 2, 0, 0, 0, 3]);
});

it('rounds the time of a piece up once, to a whole millisecond', () => {
  const drives = createDrives(world, { mainStreet: 35, otherStreets: 35 });
  // 30,857.14 ms for each street, and half of it.
  expect([drives.time(0, 2), drives.time(0, 4), drives.time(0, 1)]).toEqual([30_858, 61_716, 15_429]);
});

it('a world without streets has no crossings, and no way for cars', () => {
  const none = createDrives(unwrap(createWorld({ nodes: [{ x: 0, y: 0 }, { x: 9, y: 0 }], edges: [{ a: 0, b: 1 }], facilities: [] })), SPEEDS);
  expect(none.crossings).toEqual([]);
  expect(() => none.time(0, 1)).toThrow('on no street');
});

it('a car is two metres to the right of the middle of its street, also around a corner', () => {
  const at = (metres: number): number[] => Object.values(onTheRight(world, [0, 2, 4], metres));
  expect([at(0), at(100), at(300), at(400), at(600), at(700)]).toEqual([[0, -2], [100, -2], [300, -2], [302, 100], [302, 300], [302, 300]]);
  expect(Object.values(onTheRight(world, [4, 2], 100))).toEqual([298, 200]);
  // A drive between two buildings with the same entrance.
  expect(Object.values(onTheRight(world, [1], 0))).toEqual([150, 0]);
});
