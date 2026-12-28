/** Shortest walks on the pedestrian graph. `drive.ts` uses the same search for cars. */
import { IntQueue, type Duration } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';

/** Metres per second, for everybody (SIMULATION_DESIGN.md). */
export const WALKING_SPEED = 1.35;

/** In ms. It is in whole seconds, and at least one, so that time passes on every walk. */
export const walkingTime = (metres: number): Duration => (Math.max(1, Math.ceil(metres / WALKING_SPEED)) * 1000) as Duration;

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Route {
  /** Pedestrian nodes from the first to the last. */
  readonly nodes: readonly number[];
  /** In metres. */
  readonly length: number;
}

/** The part of a world that a search needs. */
export type Graph = Pick<WorldView, 'nodeCount' | 'forEachNeighbour'>;

/** How much memory the remembered distances take at most, in bytes. */
const MEMORY = 64 * 1024 * 1024;

export interface Routes {
  /** The length of the shortest route from any of `starts` to any of `ends`, in metres. Much faster than `find`. */
  length(starts: readonly number[], ends: readonly number[]): number;
  /**
   * The shortest route from any of `starts` to any of `ends`. It depends only on the world and on these
   * nodes. Of equally near ends, it takes the one with the lowest number, and of equally long ways, it
   * comes to each node from the neighbour with the lowest number. So a search from the first node of a
   * route to its last gives the same route.
   */
  find(starts: readonly number[], ends: readonly number[]): Route;
}

/**
 * Finds routes in a world, and remembers for each start how far it is to every node (PHASE_2_PLAN.md §6.1).
 * With `limit` starts remembered, the oldest one is forgotten for a new one.
 */
export function createRoutes(world: Graph, limit = Math.max(1, Math.floor(MEMORY / (8 * world.nodeCount)))): Routes {
  /** For each start, the distances to all nodes, if they are remembered. */
  const rows = Array.from({ length: world.nodeCount }, (): Float64Array | undefined => undefined);
  const remembered = new IntQueue();

  const rowFrom = (start: number): Float64Array => {
    let row = rows[start];
    if (row === undefined) {
      if (remembered.size === limit) rows[remembered.shift()] = undefined;
      row = distancesFrom(world, start);
      rows[start] = row;
      remembered.push(start);
    }
    return row;
  };

  /** The distance to a node from the nearest of `starts`. */
  const distanceFrom = (starts: readonly number[]): ((node: number) => number) => {
    const from = starts.map(rowFrom);
    return (node) => from.reduce((least, row) => Math.min(least, row[node]!), Infinity);
  };

  return {
    // A plain loop, because each decision asks this for every stop.
    length: (starts, ends) => {
      let least = Infinity;
      for (const start of starts) {
        const row = rowFrom(start);
        for (const end of ends) if (row[end]! < least) least = row[end]!;
      }
      return least;
    },
    find: (starts, ends) => {
      const distance = distanceFrom(starts);
      let node = ends.reduce((best, end) => {
        const [d, least] = [distance(end), distance(best)];
        return d < least || (d === least && end < best) ? end : best;
      });
      const length = distance(node);
      const nodes = [node];
      // Backwards, along neighbours from which the distance fits exactly, until one of the starts.
      for (let left = length; left > 0; left = distance(node)) {
        let before = Infinity;
        world.forEachNeighbour(node, (other, metres) => {
          if (other < before && distance(other) + metres === left) before = other;
        });
        node = before;
        nodes.push(node);
      }
      return { nodes: nodes.reverse(), length };
    },
  };
}

/**
 * In metres. A node is looked at again whenever a shorter way to it is found, until there is none. The
 * order does not matter for the result: it is the least sum of lengths, added from the start on. Nodes further away than `longest` are at infinity.
 */
export function distancesFrom(world: Graph, start: number, longest = Infinity): Float64Array {
  const distance = new Float64Array(world.nodeCount).fill(Infinity);
  const waiting = new Uint8Array(world.nodeCount);
  const queue = new IntQueue(world.nodeCount);
  distance[start] = 0;
  queue.push(start);
  while (queue.size > 0) {
    const node = queue.shift();
    waiting[node] = 0;
    world.forEachNeighbour(node, (next, metres) => {
      const d = distance[node]! + metres;
      if (d >= distance[next]! || d > longest) return;
      distance[next] = d;
      if (waiting[next] === 0) queue.push(next);
      waiting[next] = 1;
    });
  }
  return distance;
}

/** The point `metres` along the route. */
export const pointAlong = (world: WorldView, { nodes }: Route, metres: number): Point => pointOnLine(nodes.map((node) => ({ x: world.nodeX(node), y: world.nodeY(node) })), metres);

/** The point `metres` along the line through `points`. */
export function pointOnLine(points: readonly Point[], metres: number): Point {
  let left = metres;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const length = Math.sqrt(dx * dx + dy * dy);
    if (left < length) return { x: a.x + (dx * left) / length, y: a.y + (dy * left) / length };
    left -= length;
  }
  return points.at(-1)!;
}
