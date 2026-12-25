/** The numbers that show the character of a city (PHASE_2_PLAN.md §5), taken from the finished world only. */
import { dmath } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';

export type CityMeasurements = {
  /** From the westernmost to the easternmost point, and from the southernmost to the northernmost, in metres. */
  readonly width: number;
  readonly height: number;
  /** The length of all streets, in metres. */
  readonly streets: number;
  readonly blocks: number;
  /** Junctions of three or more streets. Those on the outer edge do not count, because no street can carry on there. */
  readonly junctions: number;
  readonly fourWayJunctions: number;
  readonly lots: number;
  /** The average area of a block, in square metres. */
  readonly blockArea: number;
};

/** For a world whose nodes all have two neighbours or more. */
export function measureCity(world: WorldView): CityMeasurements {
  const nodes = Array.from({ length: world.nodeCount }, (_, n) => n);
  const [xs, ys] = [nodes.map((n) => world.nodeX(n)), nodes.map((n) => world.nodeY(n))];
  let ends = 0;
  let length = 0;
  const degrees = nodes.map((n) => {
    let degree = 0;
    world.forEachNeighbour(n, (_, metres) => {
      degree += 1;
      length += metres;
    });
    ends += degree;
    return degree;
  });
  const onEdge = outerEdge(world);
  const inside = degrees.filter((degree, n) => degree >= 3 && !onEdge[n]);
  let land = 0;
  for (let lot = 0; lot < world.lotCount; lot++) land += lotArea(world, lot);
  const blocks = ends / 2 - world.nodeCount + 1;
  const span = (values: readonly number[]): number => values.reduce((a, b) => Math.max(a, b)) - values.reduce((a, b) => Math.min(a, b));
  return {
    width: span(xs),
    height: span(ys),
    // Each edge was seen from both ends.
    streets: length / 2,
    blocks,
    junctions: inside.length,
    fourWayJunctions: inside.filter((degree) => degree === 4).length,
    lots: world.lotCount,
    blockArea: land / blocks,
  };
}

/** In square metres. The area of a block is the sum of its lots. */
export function lotArea(world: WorldView, lot: number): number {
  const count = world.lotPointCount(lot);
  let double = 0;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    double += world.lotX(lot, i) * world.lotY(lot, next) - world.lotX(lot, next) * world.lotY(lot, i);
  }
  return double / 2;
}

/** For each node, whether it is on the outer edge. This walks once around the network, and always takes the street furthest to the right. */
function outerEdge(world: WorldView): boolean[] {
  const seen = Array.from({ length: world.nodeCount }, () => false);
  const direction = (from: number, to: number): number => dmath.atan2(world.nodeY(to) - world.nodeY(from), world.nodeX(to) - world.nodeX(from));
  /** The first street to the left of the direction `back`, which points to where the walk comes from. */
  const next = (node: number, back: number): number => {
    let [best, smallest] = [node, Infinity];
    world.forEachNeighbour(node, (other) => {
      const turn = direction(node, other) - back;
      const left = turn > 0 ? turn : turn + 2 * Math.PI;
      if (left < smallest) [best, smallest] = [other, left];
    });
    return best;
  };

  let first = 0;
  for (let n = 1; n < world.nodeCount; n++) if (world.nodeY(n) < world.nodeY(first)) first = n;
  // Nothing is further south than the first node, so the walk may as well come from there.
  const second = next(first, -Math.PI / 2);
  let [from, to] = [first, second];
  do {
    seen[to] = true;
    [from, to] = [to, next(to, direction(to, from))];
  } while (from !== first || to !== second);
  return seen;
}
