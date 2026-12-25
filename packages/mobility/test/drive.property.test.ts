/** The times and the ways of cars are those of a plain search, on random streets, also with many equally fast ways. */
import fc from 'fast-check';
import { unwrap } from '@cityscape/kernel';
import { createWorld, type WorldView } from '@cityscape/world';
import { expect, it } from 'vitest';
import { createDrives } from '../src/drive.js';

/** A run takes about 4 ms, and the nightly test makes 100,000 of them. */
const TIMEOUT = Math.max(30_000, Number(process.env['FC_NUM_RUNS'] ?? '1000') * 10);

const SPEEDS = { mainStreet: 50, otherStreets: 30 };
/** A street from a crossing to another one. With `bend`, it has a point in between, so far to the side, where cars can stand. */
interface Line {
  readonly a: number;
  readonly b: number;
  readonly bend: number;
  readonly main: boolean;
}

/** In whole milliseconds, along the points of the street from the one at `from` to the one at `to`. */
function timeOf(world: WorldView, street: number, from = 0, to = world.streetNodeCount(street) - 1): number {
  const at = (i: number): readonly [number, number] => [world.nodeX(world.streetNode(street, i)), world.nodeY(world.streetNode(street, i))];
  let metres = 0;
  for (let i = from; i < to; i++) metres += Math.sqrt((at(i + 1)[0] - at(i)[0]) ** 2 + (at(i + 1)[1] - at(i)[1]) ** 2);
  return Math.ceil((metres * 3600) / (world.isMainStreet(street) ? 50 : 30));
}

/** For all points, the ones after them with the time until there: a whole street, or the piece to the point in between. */
function piecesOf(world: WorldView): [to: number, time: number][][] {
  const pieces = Array.from({ length: world.nodeCount }, (): [number, number][] => []);
  for (let s = 0; s < world.streetCount; s++) {
    const nodes = Array.from({ length: world.streetNodeCount(s) }, (_, i) => world.streetNode(s, i));
    for (let i = 0; i < nodes.length; i++) {
      for (let k = i + 1; k < nodes.length; k++) {
        pieces[nodes[i]!]!.push([nodes[k]!, timeOf(world, s, i, k)]);
        pieces[nodes[k]!]!.push([nodes[i]!, timeOf(world, s, i, k)]);
      }
    }
  }
  return pieces;
}

/** The fastest time between all points (Floyd and Warshall). */
function search(pieces: readonly (readonly [number, number])[][]): number[][] {
  const best = pieces.map((from, a) => pieces.map((_, b) => (a === b ? 0 : (from.find(([to]) => to === b)?.[1] ?? Infinity))));
  const all = best.map((_, n) => n);
  for (const via of all) for (const a of all) for (const b of all) best[a]![b] = Math.min(best[a]![b]!, best[a]![via]! + best[via]![b]!);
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
      const pieces = piecesOf(world);
      const best = search(pieces);
      const all = best.map((_, n) => n);
      const crossing = (n: number): boolean => n < SIZE * SIZE;
      expect(drives.crossings).toEqual(all.filter(crossing));
      expect(all.map((a) => all.map((b) => drives.time(a, b)))).toEqual(best);
      const pairs = all.flatMap((a) => all.filter((b) => b !== a).map((b) => [a, b] as const));
      // The goal itself comes first. Nobody drives through a point in between that is not the goal.
      const next = (a: number, b: number): readonly [number, number] =>
        pieces[a]!.filter(([n, time]) => (n === b || crossing(n)) && time + best[n]![b]! === best[a]![b]).sort(([n], [m]) => Number(m === b) - Number(n === b) || n - m)[0]!;
      expect(pairs.map(([a, b]) => drives.next(a, b)).map(({ node, time }) => [node, time])).toEqual(pairs.map(([a, b]) => next(a, b)));
    }),
  );
}, TIMEOUT);
