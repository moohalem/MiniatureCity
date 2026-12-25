/** The remembered times and the ways of cars are those of a plain search, on random streets, also with many equally fast ways. */
import fc from 'fast-check';
import { unwrap } from '@cityscape/kernel';
import { createWorld, type WorldView } from '@cityscape/world';
import { expect, it } from 'vitest';
import { createDrives } from '../src/drive.js';

const SPEEDS = { mainStreet: 50, otherStreets: 30 };
/** A street from a crossing to another one. With `bend`, it has a point in between, so far to the side. */
interface Line {
  readonly a: number;
  readonly b: number;
  readonly bend: number;
  readonly main: boolean;
}

/** In whole milliseconds, along the points of the street. */
function timeOf(world: WorldView, street: number): number {
  const points = Array.from({ length: world.streetNodeCount(street) }, (_, i) => world.streetNode(street, i)).map((n) => [world.nodeX(n), world.nodeY(n)] as const);
  const metres = points.slice(1).reduce((sum, [x, y], i) => sum + Math.sqrt((x - points[i]![0]) ** 2 + (y - points[i]![1]) ** 2), 0);
  return Math.ceil((metres * 3600) / (world.isMainStreet(street) ? 50 : 30));
}

/** The fastest time between all crossings (Floyd and Warshall). */
function search(count: number, lines: readonly (Line & { time: number })[]): number[][] {
  const best = Array.from({ length: count }, (_, a) => Array.from({ length: count }, (_, b) => (a === b ? 0 : Infinity)));
  for (const { a, b, time } of lines) best[a]![b] = best[b]![a] = time;
  for (let via = 0; via < count; via++) for (let a = 0; a < count; a++) for (let b = 0; b < count; b++) best[a]![b] = Math.min(best[a]![b]!, best[a]![via]! + best[via]![b]!);
  return best;
}

const SIZE = 5;
/** Crossings on a board of 5 × 5, exactly 100 m apart, so many ways are equally fast. Each one after the first has a street to an earlier one. */
const network = fc
  .tuple(
    fc.array(fc.nat(1000), { minLength: SIZE * SIZE - 1, maxLength: SIZE * SIZE - 1 }),
    fc.array(fc.tuple(fc.nat(SIZE * SIZE - 1), fc.nat(SIZE * SIZE - 1)), { maxLength: 60 }),
    fc.array(fc.tuple(fc.constantFrom(0, 0, 0, 30), fc.boolean()), { minLength: 90, maxLength: 90 }),
  )
  .map(([tree, more, kinds]) => {
    const lines: Line[] = [];
    const add = (a: number, b: number): void => {
      if (a === b || lines.some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return;
      const [bend, main] = kinds[lines.length]!;
      lines.push({ a, b, bend, main });
    };
    tree.forEach((n, k) => add(k + 1, n % (k + 1)));
    // Most of the others lead to the next crossing on the board.
    more.forEach(([a, b], k) => (k % 4 === 0 ? add(a, b) : add(a, (a + (k % 2 === 0 ? 1 : SIZE)) % (SIZE * SIZE))));
    return lines;
  });

/** The world with these streets. The points in between come after the crossings. */
function worldOf(lines: readonly Line[]): WorldView {
  const at = (n: number): readonly [number, number] => [100 * (n % SIZE), 100 * Math.floor(n / SIZE)];
  const nodes = Array.from({ length: SIZE * SIZE }, (_, n) => ({ x: at(n)[0], y: at(n)[1] }));
  const streets = lines.map(({ a, b, bend, main }) => {
    if (bend === 0) return { nodes: [a, b], main };
    const [[ax, ay], [bx, by]] = [at(a), at(b)];
    const length = Math.hypot(bx - ax, by - ay);
    const middle = nodes.push({ x: (ax + bx) / 2 - (bend * (by - ay)) / length, y: (ay + by) / 2 + (bend * (bx - ax)) / length }) - 1;
    return { nodes: [a, middle, b], main };
  });
  const edges = streets.flatMap((s) => s.nodes.slice(1).map((b, k) => ({ a: s.nodes[k]!, b })));
  return unwrap(createWorld({ nodes, edges, facilities: [], streets }));
}

it('gives the fastest times, and of equally fast ways the crossing with the lowest number', () => {
  fc.assert(
    fc.property(network, (some) => {
      const world = worldOf(some);
      const drives = createDrives(world, SPEEDS);
      const lines = some.map((line, s) => ({ ...line, time: timeOf(world, s) }));
      const best = search(SIZE * SIZE, lines);
      expect(drives.crossings).toEqual(best.map((_, n) => n));
      const all = best.map((_, n) => n);
      expect(all.map((a) => all.map((b) => drives.time(a, b)))).toEqual(best);
      const next = (a: number, b: number): number =>
        Math.min(...lines.flatMap((l) => (l.a === a ? [[l.b, l.time]] : l.b === a ? [[l.a, l.time]] : [])).map(([n, time]) => (time! + best[n!]![b]! === best[a]![b] ? n! : Infinity)));
      const pairs = all.flatMap((a) => all.filter((b) => b !== a).map((b) => [a, b] as const));
      expect(pairs.map(([a, b]) => drives.next(a, b))).toEqual(pairs.map(([a, b]) => next(a, b)));
    }),
  );
});
