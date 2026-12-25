import { unwrap } from '@cityscape/kernel';
import { createWorld } from '@cityscape/world';
import { expect, it } from 'vitest';
import { createDrives } from '../src/drive.js';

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

it('counts only crossings, and cars are faster on the main street', () => {
  const drives = createDrives(world, { mainStreet: 50, otherStreets: 30 });
  expect(drives.crossings).toEqual([0, 2, 3, 4]);
  // 300 m take 36 s at 30 km/h, and 21.6 s at 50 km/h.
  expect([drives.time(0, 0), drives.time(0, 1), drives.time(2, 3), drives.time(0, 3), drives.time(3, 0)]).toEqual([0, 36_000, 21_600, 57_600, 57_600]);
  expect([drives.next(0, 3), drives.next(3, 0), drives.next(2, 0)]).toEqual([2, 2, 0]);
});

it('takes the crossing with the lower number where two ways are equally fast, in both directions', () => {
  const drives = createDrives(world, { mainStreet: 30, otherStreets: 30 });
  expect([drives.next(0, 3), drives.next(3, 0), drives.next(1, 2), drives.next(2, 1)]).toEqual([1, 1, 0, 0]);
});

it('rounds the time of a street up once, to a whole millisecond', () => {
  const drives = createDrives(world, { mainStreet: 35, otherStreets: 35 });
  // 30,857.14 ms for each street.
  expect([drives.time(0, 1), drives.time(0, 3)]).toEqual([30_858, 61_716]);
});

it('a world without streets has no crossings', () => {
  const { nodes, edges } = { nodes: [{ x: 0, y: 0 }, { x: 9, y: 0 }], edges: [{ a: 0, b: 1 }] };
  expect(createDrives(unwrap(createWorld({ nodes, edges, facilities: [] })), { mainStreet: 50, otherStreets: 30 }).crossings).toEqual([]);
});
