/** The remembered distances give exactly the routes of the search of Phase 1, which is kept here (PHASE_2_PLAN.md §6.1). */
import fc from 'fast-check';
import { createRng, unwrap } from '@cityscape/kernel';
import { createWorld, type WorldView } from '@cityscape/world';
import { expect, it } from 'vitest';
import { createRoutes, type Route } from '../src/route.js';

/**
 * Dijkstra. Nodes are visited by distance, then by index, and a node reached by two equally long ways
 * keeps the one from the lower index.
 */
function search(world: WorldView, starts: readonly number[], ends: readonly number[]): Route {
  const distance = new Float64Array(world.nodeCount).fill(Infinity);
  const before = new Int32Array(world.nodeCount).fill(-1);
  const visited = new Uint8Array(world.nodeCount);
  for (const node of starts) distance[node] = 0;
  for (;;) {
    let node = -1;
    for (let n = 0; n < world.nodeCount; n++) {
      if (visited[n] === 0 && (node < 0 || distance[n]! < distance[node]!)) node = n;
    }
    if (ends.includes(node)) {
      const nodes: number[] = [];
      for (let n = node; n >= 0; n = before[n]!) nodes.unshift(n);
      return { nodes, length: distance[node]! };
    }
    visited[node] = 1;
    world.forEachNeighbour(node, (next, length) => {
      const d = distance[node]! + length;
      if (visited[next] === 1 || d > distance[next]! || (d === distance[next] && node > before[next]!)) return;
      distance[next] = d;
      before[next] = node;
    });
  }
}

const SIZE = 7;
/**
 * A board of 7 × 7 nodes, whose numbers are mixed. The lines are at `line(0)`, `line(1)` and so on, and each
 * node is moved by up to `shift`.
 */
function board(line: (i: number) => number, shift: number): WorldView {
  const rng = createRng(1, 'board');
  const number = Array.from({ length: SIZE * SIZE }, (_, n) => (n * 20) % (SIZE * SIZE));
  const nodes: { x: number; y: number }[] = [];
  const edges: { a: number; b: number }[] = [];
  number.forEach((n, k) => {
    const [i, j] = [k % SIZE, Math.floor(k / SIZE)];
    nodes[n] = { x: line(i) + shift * rng.next(), y: line(j) + shift * rng.next() };
    if (i > 0) edges.push({ a: n, b: number[k - 1]! });
    if (j > 0) edges.push({ a: n, b: number[k - SIZE]! });
  });
  return unwrap(createWorld({ nodes, edges, facilities: [] }));
}
const boards = [
  // Many ways are equally long.
  board((i) => 100 * i, 0),
  // They would be, but their sums are rounded differently.
  board((i) => 3.3 * i * (i + 1), 0),
  board((i) => 100 * i, 30),
];

it('gives the same routes as a search each time, however few distances it may remember', () => {
  const some = fc.uniqueArray(fc.nat(SIZE * SIZE - 1), { minLength: 1, maxLength: 3 });
  fc.assert(
    fc.property(fc.constantFrom(...boards), fc.constantFrom(1, 2, 5, undefined), fc.array(fc.tuple(some, some), { minLength: 1, maxLength: 5 }), (world, limit, questions) => {
      const routes = createRoutes(world, limit);
      for (const [starts, ends] of questions) {
        const route = search(world, starts, ends);
        expect(routes.length(starts, ends)).toBe(route.length);
        expect(routes.find(starts, ends)).toEqual(route);
      }
    }),
  );
});
