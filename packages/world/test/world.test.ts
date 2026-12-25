import { KernelError, unwrap } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { CAPACITY_ROLES, createWorld, type WorldParts } from '../src/index.js';

/** `WorldParts` without the `readonly`s, so tests can edit it. */
type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type Parts = Mutable<Required<WorldParts>>;

/**
 * A 30 × 40 m block of paths with one diagonal, a home, a shop and a looping bus route:
 *
 *     3 ─── 2      home at entrance 0, shop at entrances 1 and 2,
 *     │   ╱ │      bus stops at nodes 1 and 3
 *     0 ─── 1
 */
function block(): Parts {
  return {
    nodes: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }, { x: 0, y: 40 }],
    edges: [{ a: 0, b: 1 }, { a: 1, b: 2 }, { a: 2, b: 3 }, { a: 3, b: 0 }, { a: 0, b: 2 }],
    facilities: [
      {
        type: 0,
        footprint: [{ x: -10, y: -10 }, { x: -2, y: -10 }, { x: -2, y: -2 }],
        entrances: [0],
        capacity: { staff: 0, visitor: 2, resident: 4, student: 0 },
      },
      {
        type: 3,
        footprint: [{ x: 32, y: 2 }, { x: 40, y: 2 }, { x: 40, y: 30 }, { x: 32, y: 30 }],
        entrances: [1, 2],
        capacity: { staff: 5, visitor: 20, resident: 0, student: 0 },
      },
    ],
    route: {
      path: [{ x: 30, y: 0 }, { x: 30, y: 40 }, { x: 0, y: 40 }, { x: 0, y: 0 }, { x: 30, y: 0 }],
      stops: [{ at: 0, node: 1 }, { at: 2, node: 3 }],
    },
    lots: [],
    streets: [],
  };
}

/** The block after `edit`. */
function edited(edit: (p: Parts) => void): Parts {
  const p = block();
  edit(p);
  return p;
}

const build = (parts: WorldParts) => unwrap(createWorld(parts));

describe('WorldView', () => {
  const world = build(block());

  it('reads the pedestrian graph', () => {
    expect(world.nodeCount).toBe(4);
    expect([world.nodeX(2), world.nodeY(2)]).toEqual([30, 40]);
    const near = (node: number) => {
      const out: number[][] = [];
      world.forEachNeighbour(node, (n, length) => out.push([n, length]));
      return out;
    };
    expect(near(0)).toEqual([[1, 30], [3, 40], [2, 50]]);
    expect(near(2)).toEqual([[1, 40], [3, 30], [0, 50]]);
  });

  it('reads facilities', () => {
    expect(world.facilityCount).toBe(2);
    expect(world.facilityType(1)).toBe(3);
    expect(CAPACITY_ROLES.map((role) => world.capacity(1, role))).toEqual([5, 20, 0, 0]);
    expect([world.entranceCount(0), world.entrance(0, 0)]).toEqual([1, 0]);
    expect([world.entranceCount(1), world.entrance(1, 0), world.entrance(1, 1)]).toEqual([2, 1, 2]);
    expect([world.footprintPointCount(0), world.footprintPointCount(1)]).toEqual([3, 4]);
    expect([world.footprintX(1, 2), world.footprintY(1, 2)]).toEqual([40, 30]);
  });

  it('reads the bus route', () => {
    expect([world.routePointCount, world.routeX(1), world.routeY(1), world.routeLength]).toEqual([5, 30, 40, 140]);
    expect([world.stopCount, world.stopNode(1), world.stopDistance(0), world.stopDistance(1)]).toEqual([2, 3, 0, 70]);
  });

  it('refuses an index out of range', () => {
    const reads: (() => unknown)[] = [
      () => world.nodeX(4),
      () => world.nodeY(-1),
      () => world.forEachNeighbour(4, () => undefined),
      () => world.facilityType(2),
      () => world.capacity(2, 'staff'),
      () => world.capacity(0, 'driver' as 'staff'),
      () => world.entranceCount(2),
      () => world.entrance(0, 1), // exists in the next facility
      () => world.entrance(1, -1),
      () => world.footprintX(0, 3),
      () => world.footprintY(1, 0.5),
      () => world.routeX(5),
      () => world.stopNode(2),
      () => world.stopDistance(NaN),
    ];
    for (const read of reads) expect(read, String(read)).toThrow(KernelError);
  });
});

it('a world needs no bus route', () => {
  const { route: _, ...parts } = block();
  const world = build(parts);
  expect([world.nodeCount, world.facilityCount, world.routePointCount, world.stopCount]).toEqual([4, 2, 0, 0]);
  expect(world.computeHash()).toBe(world.hash);
  expect(world.hash).not.toBe(build(block()).hash);
});

/** The block with two lots: a triangle, and a square. */
const withLots = (): Parts =>
  edited((p) => (p.lots = [{ block: 4, outline: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 40 }] }, { block: 5, outline: [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }, { x: 0, y: 9 }] }]));

describe('lots', () => {
  it('are read by their number', () => {
    const world = build(withLots());
    expect([world.lotCount, world.lotBlock(0), world.lotBlock(1), world.lotPointCount(0), world.lotPointCount(1)]).toEqual([2, 4, 5, 3, 4]);
    expect([world.lotX(0, 2), world.lotY(0, 2), world.lotX(1, 1), world.lotY(1, 3)]).toEqual([30, 40, 9, 9]);
    for (const wrong of [() => world.lotBlock(2), () => world.lotPointCount(2), () => world.lotX(0, 3), () => world.lotY(1, -1)]) expect(wrong).toThrow(KernelError);
  });

  it('count for the hash, but a world without any keeps the hash that it had before there were lots', () => {
    const { lots: _, ...parts } = block();
    expect(build(parts).hash).toBe(build(block()).hash);
    const edits: ((p: Parts) => void)[] = [() => undefined, (p) => p.lots.pop(), (p) => (p.lots[0]!.block = 5), (p) => p.lots[1]!.outline.pop(), (p) => (p.lots[0]!.outline[1]!.x = 29), (p) => (p.lots[0]!.outline[2]!.y = 41)];
    const edited = edits.map((edit) => {
      const p = withLots();
      edit(p);
      return p;
    });
    const hashes = [block(), ...edited].map((p) => build(p).hash);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('are refused without a block or a real outline', () => {
    const paths = (edit: (p: Parts) => void): string[] => {
      const p = withLots();
      edit(p);
      const r = createWorld(p);
      return r.ok ? [] : r.error.map((i) => i.path);
    };
    expect(paths((p) => (p.lots[0]!.block = -1))).toEqual(['lots[0].block']);
    expect(paths((p) => p.lots[0]!.outline.pop())).toEqual(['lots[0].outline']);
    expect(paths((p) => (p.lots[1]!.outline[2]!.x = NaN))).toEqual(['lots[1].outline[2]']);
  });
});

/**
 * The block with streets. Three edges meet at the nodes 0, 2 and 4, so they are crossings. Streets also end at the new nodes
 * 5 and 6. The nodes 1 and 3 are on the way.
 */
const withStreets = (edit: (p: Parts) => void = () => undefined): Parts =>
  edited((p) => {
    p.nodes.push({ x: 15, y: 25 }, { x: 60, y: 40 }, { x: 20, y: 60 });
    p.edges = [[0, 1], [1, 2], [0, 4], [4, 2], [2, 5], [5, 3], [3, 0], [4, 6]].map(([a, b]) => ({ a: a!, b: b! }));
    p.streets = [
      { nodes: [0, 1, 2], main: true },
      { nodes: [2, 5], main: false },
      { nodes: [5, 3, 0], main: false },
      { nodes: [0, 4], main: false },
      { nodes: [4, 2], main: false },
      { nodes: [6, 4], main: false },
    ];
    edit(p);
  });

describe('streets', () => {
  it('are read by their number', () => {
    const world = build(withStreets());
    expect([world.streetCount, world.isMainStreet(0), world.isMainStreet(1), world.streetNodeCount(0), world.streetNodeCount(1)]).toEqual([6, true, false, 3, 2]);
    expect([world.streetNode(0, 1), world.streetNode(1, 0), world.streetNode(2, 2)]).toEqual([1, 2, 0]);
    for (const wrong of [() => world.isMainStreet(6), () => world.streetNodeCount(-1), () => world.streetNode(1, 2), () => world.streetNode(6, 0)]) expect(wrong).toThrow(KernelError);
  });

  it('count for the hash, but a world without any keeps the hash that it had before there were streets', () => {
    const { streets: _, ...parts } = block();
    expect(build(parts).hash).toBe(build(block()).hash);
    const same = withStreets();
    const edits = [same, withStreets((p) => (p.streets = [])), withStreets((p) => (p.streets[1]!.main = true)), withStreets((p) => p.streets[1]!.nodes.reverse()), withStreets((p) => p.streets.reverse())];
    expect(new Set(edits.map((p) => build(p).hash)).size).toBe(edits.length);
  });

  const refused: [rule: string, issue: string, edit: (p: Parts) => void][] = [
    ['its nodes exist', 'streets[1].nodes[1]: no pedestrian node 9', (p) => (p.streets[1]!.nodes[1] = 9)],
    ['it has two ends', 'streets[1].nodes: must lead from one crossing to another', (p) => p.streets[1]!.nodes.pop()],
    ['it does not come back to its start', 'streets[0].nodes: must lead from one crossing to another', (p) => (p.streets[0]!.nodes = [0, 1, 2, 4, 0])],
    ['there is an edge between its nodes', 'streets[1].nodes[1]: no edge from node 2', (p) => (p.streets[1]!.nodes[1] = 6)],
    ['no other street uses its edges', 'streets[6].nodes[1]: the edge from node 5 is already part of streets[1]', (p) => p.streets.push({ nodes: [5, 2], main: false })],
    ['it does not turn round', 'streets[1].nodes[2]: the edge from node 5 is already part of streets[1]', (p) => (p.streets[1]!.nodes = [2, 5, 2, 5])],
    ['it has no crossing on its way', 'streets[3].nodes[1]: is a crossing in the middle of the street', (p) => p.streets.splice(3, 2, { nodes: [0, 4, 2], main: false })],
    ['all edges are part of streets', 'edges[4]: is not part of a street', (p) => p.streets.splice(1, 1)],
    ['no other street joins its crossings', 'streets[3].nodes: joins the same crossings as streets[0]', (p) => (p.edges.pop(), p.nodes.pop(), p.streets.splice(3, 3, { nodes: [0, 4, 2], main: false }))],
  ];
  it.each(refused)('are refused unless for each one, %s', (_, issue, edit) => {
    const r = createWorld(withStreets(edit));
    expect(r.ok ? [] : r.error.map((i) => `${i.path}: ${i.message}`)).toContain(issue);
  });
});

describe('createWorld', () => {
  const refused: [rule: string, path: string, edit: (p: Parts) => void][] = [
    ['node coordinates are finite', 'nodes[2]', (p) => (p.nodes[2]!.x = NaN)],
    ['edge ends exist', 'edges[0].a', (p) => (p.edges[0]!.a = 4)],
    ['edge ends are whole numbers', 'edges[0].b', (p) => (p.edges[0]!.b = 1.5)],
    ['an edge joins two nodes', 'edges[5]', (p) => p.edges.push({ a: 1, b: 1 })],
    ['an edge has a length', 'edges[5]', (p) => (p.nodes.push({ x: 0, y: 0 }), p.edges.push({ a: 0, b: 4 }))],
    ['an edge is given once, in either direction', 'edges[5]', (p) => p.edges.push({ a: 1, b: 0 })],
    ['all nodes are connected', 'nodes[4]', (p) => p.nodes.push({ x: 99, y: 99 })],
    ['a facility type is a whole number from 0', 'facilities[0].type', (p) => (p.facilities[0]!.type = -1)],
    ['a footprint has 3 points', 'facilities[0].footprint', (p) => p.facilities[0]!.footprint.pop()],
    ['footprint coordinates are finite', 'facilities[0].footprint[1]', (p) => (p.facilities[0]!.footprint[1]!.y = Infinity)],
    ['footprint points differ', 'facilities[1].footprint[4]', (p) => p.facilities[1]!.footprint.push({ x: 32, y: 2 })],
    ['a footprint encloses an area', 'facilities[0].footprint', (p) => (p.facilities[0]!.footprint = [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }])],
    ['a footprint area is finite', 'facilities[0].footprint', (p) => (p.facilities[0]!.footprint = [{ x: 1e200, y: 1e200 }, { x: 2e200, y: 2e200 }, { x: 3e200, y: 3e200 }])],
    ['a facility has an entrance', 'facilities[0].entrances', (p) => p.facilities[0]!.entrances.pop()],
    ['entrances exist', 'facilities[1].entrances[1]', (p) => (p.facilities[1]!.entrances[1] = 4)],
    ['entrances differ', 'facilities[1].entrances[1]', (p) => (p.facilities[1]!.entrances[1] = 1)],
    ['capacities are whole numbers from 0', 'facilities[1].capacity.staff', (p) => (p.facilities[1]!.capacity.staff = 2.5)],
    ['a facility holds someone', 'facilities[0].capacity', (p) => (p.facilities[0]!.capacity = { staff: 0, visitor: 0, resident: 0, student: 0 })],
    ['a route has 2 points', 'route.path', (p) => (p.route.path.length = 1)],
    ['route coordinates are finite', 'route.path[3]', (p) => (p.route.path[3]!.x = NaN)],
    ['route points in a row differ', 'route.path[5]', (p) => p.route.path.push({ x: 30, y: 0 })],
    ['a route segment has a finite length', 'route.path[5]', (p) => p.route.path.push({ x: 1e200, y: 0 })],
    ['every segment adds to the route distance', 'route.path[6]', (p) => p.route.path.push({ x: 1e100, y: 0 }, { x: 1e100, y: 1 })],
    ['a route has 2 stops', 'route.stops', (p) => p.route.stops.pop()],
    ['stops are on the route', 'route.stops[1].at', (p) => (p.route.stops[1]!.at = 5)],
    ['stops are in route order', 'route.stops[1].at', (p) => (p.route.stops[1] = { at: 0, node: 1 })],
    ['stop nodes exist', 'route.stops[1].node', (p) => (p.route.stops[1]!.node = 4)],
    ['a stop is where its node is', 'route.stops[1]', (p) => (p.route.stops[1]!.node = 2)],
  ];
  it.each(refused)('refuses a world unless %s', (_, path, edit) => {
    const r = createWorld(edited(edit));
    if (r.ok) throw new Error('accepted');
    expect(r.error.map((issue) => issue.path)).toContain(path);
  });

  it('reports every problem at once', () => {
    const r = createWorld(edited((p) => (p.edges.push({ a: 1, b: 1 }), p.facilities[1]!.entrances.push(9), p.route.stops.pop())));
    expect(r.ok ? [] : r.error.map((issue) => issue.path)).toEqual(['edges[5]', 'facilities[1].entrances[2]', 'route.stops']);
  });

  it('keeps nothing of its input', () => {
    const parts = block();
    const world = build(parts);
    parts.nodes[0]!.x = 5;
    parts.edges.pop();
    parts.facilities[0]!.capacity.visitor = 9;
    parts.facilities[1]!.entrances.pop();
    parts.route.stops[1]!.at = 1;
    expect(world.computeHash()).toBe(world.hash);
    expect(world.hash).toBe(build(block()).hash);
    expect([world.nodeX(0), world.capacity(0, 'visitor'), world.entranceCount(1), world.stopDistance(1)]).toEqual([0, 2, 2, 70]);
  });

  it('exposes no array and no writable field', () => {
    const world = build({ ...withStreets(), lots: withLots().lots });
    expect(Reflect.ownKeys(world)).toEqual([]);
    const members = Object.entries(Object.getOwnPropertyDescriptors(Object.getPrototypeOf(world) as object));
    expect(members.length).toBeGreaterThan(20);
    for (const [name, member] of members) {
      if (name === 'constructor') continue;
      expect(member.set, name).toBeUndefined();
      const arg = name === 'forEachNeighbour' ? (...seen: unknown[]) => expect(seen.map((v) => typeof v)).toEqual(['number', 'number']) : name === 'capacity' ? 'staff' : 0;
      const value: unknown = member.get ? member.get.call(world) : (member.value as (...args: unknown[]) => unknown).call(world, 0, arg);
      expect(typeof value, name).toBe({ forEachNeighbour: 'undefined', isMainStreet: 'boolean' }[name] ?? 'number');
    }
  });
});

describe('hash', () => {
  it('equals the golden value', () => {
    expect(build(block()).hash.toString(16)).toBe('969e84b5');
  });

  it('changes with every part of the world', () => {
    const edits: ((p: Parts) => void)[] = [
      (p) => (p.nodes[0]!.x = 1),
      (p) => (p.nodes[0]!.y = 1),
      (p) => p.edges.pop(),
      (p) => (p.edges[4] = { a: 1, b: 3 }),
      (p) => p.facilities.pop(),
      (p) => (p.facilities[0]!.type = 1),
      (p) => (p.facilities[0]!.footprint[0]!.x = -11),
      (p) => (p.facilities[0]!.footprint[0]!.y = -11),
      (p) => p.facilities[1]!.footprint.pop(),
      (p) => (p.facilities[0]!.entrances[0] = 3),
      (p) => p.facilities[0]!.entrances.push(3),
      ...CAPACITY_ROLES.map((role) => (p: Parts) => void p.facilities[0]!.capacity[role]++),
      (p) => (p.route.path[3]!.x = 1),
      (p) => (p.route.path[3]!.y = 1),
      (p) => p.route.path.pop(),
      (p) => (p.route.stops[0] = { at: 1, node: 2 }),
      (p) => p.route.stops.push({ at: 3, node: 0 }),
      // Only the node differs: node 4 is a second node at the place of node 3.
      (p) => (p.nodes.push({ x: 0, y: 40 }), p.edges.push({ a: 4, b: 0 })),
      (p) => (p.nodes.push({ x: 0, y: 40 }), p.edges.push({ a: 4, b: 0 }), (p.route.stops[1]!.node = 4)),
    ];
    const hashes = [block(), ...edits.map(edited)].map((p) => build(p).hash);
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});
