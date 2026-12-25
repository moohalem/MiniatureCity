import { unwrap } from '@cityscape/kernel';
import { createWorld, type WorldView } from '@cityscape/world';
import { describe, expect, it } from 'vitest';
import { createRoutes, pointAlong, type Route } from '../src/route.js';

const findRoute = (world: WorldView, starts: readonly number[], ends: readonly number[]): Route => createRoutes(world).find(starts, ends);

/** A graph of paths, without buildings. */
const graph = (nodes: [number, number][], edges: [number, number][]): WorldView =>
  unwrap(
    createWorld({
      nodes: nodes.map(([x, y]) => ({ x, y })),
      edges: edges.map(([a, b]) => ({ a, b })),
      facilities: [],
      route: { path: [nodes[0]!, nodes[1]!, nodes[0]!].map(([x, y]) => ({ x, y })), stops: [{ at: 0, node: 0 }, { at: 1, node: 1 }] },
    }),
  );

/**
 *     3 ─── 2 ─── 5
 *     │     │
 *     0 ─── 1 ─── 4      squares of 30 × 40 m
 */
const blocks = graph([[0, 0], [30, 0], [30, 40], [0, 40], [60, 0], [60, 40]], [[2, 3], [0, 3], [0, 1], [1, 2], [1, 4], [2, 5]]);

describe('the shortest route', () => {
  it('takes the shorter way, also when it has more corners', () => {
    const detour = graph([[0, 0], [40, 90], [20, 0], [80, 0], [60, 0]], [[0, 1], [1, 3], [0, 2], [2, 4], [4, 3]]);
    expect(findRoute(detour, [0], [3])).toEqual({ nodes: [0, 2, 4, 3], length: 80 });
  });

  it('takes the way through the lower node where two are equally long, whatever the order of the edges', () => {
    expect(findRoute(blocks, [0], [2])).toEqual({ nodes: [0, 1, 2], length: 70 });
    expect(findRoute(blocks, [2], [0])).toEqual({ nodes: [2, 1, 0], length: 70 });
  });

  it('uses the best pair of entrances', () => {
    expect(findRoute(blocks, [3, 1], [5, 4])).toEqual({ nodes: [1, 4], length: 30 });
    expect(findRoute(blocks, [1, 3], [3, 5])).toEqual({ nodes: [3], length: 0 });
  });

  it('ends at the lower of two entrances that are equally near', () => {
    expect(findRoute(blocks, [1], [4, 0]).nodes).toEqual([1, 0]);
  });

  it('gives the same route again from its first node to its last', () => {
    const route = findRoute(blocks, [0, 3], [4, 5]);
    expect(findRoute(blocks, [route.nodes[0]!], [route.nodes.at(-1)!])).toEqual(route);
  });
});

it('distances are calculated once for each start, until the limit makes room for a new one', () => {
  let asked = 0;
  const counted = { nodeCount: blocks.nodeCount, forEachNeighbour: (...args: Parameters<WorldView['forEachNeighbour']>) => ((asked += 1), blocks.forEachNeighbour(...args)) };
  const routes = createRoutes(counted as unknown as WorldView, 2);
  /** Does this start need a new calculation? Without one, a route to the start itself looks at no neighbours. */
  const calculates = (start: number): boolean => {
    asked = 0;
    routes.find([start], [start]);
    return asked > 0;
  };
  expect([0, 1, 0, 1].map(calculates)).toEqual([true, true, false, false]);
  // 2 takes the place of 0, the oldest one, and then 0 that of 1.
  expect([2, 1, 0, 2, 1].map(calculates)).toEqual([true, false, true, false, true]);
});

describe('pointAlong', () => {
  it('follows the corners of the route', () => {
    const route = findRoute(blocks, [0], [2]);
    expect([0, 15, 30, 50, 70].map((m) => pointAlong(blocks, route, m))).toEqual([{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 20 }, { x: 30, y: 40 }]);
  });

  it('stays in place on a route between two buildings with the same entrance', () => {
    expect(pointAlong(blocks, findRoute(blocks, [4], [4]), 0)).toEqual({ x: 60, y: 0 });
  });
});
