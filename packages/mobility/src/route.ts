/** Shortest walks on the pedestrian graph. */
import type { WorldView } from '@cityscape/world';

export interface Route {
  /** Pedestrian nodes from the first to the last. */
  readonly nodes: readonly number[];
  /** In metres. */
  readonly length: number;
}

/**
 * The shortest route from any of `starts` to any of `ends` (Dijkstra). Equal choices always give the
 * same route: nodes are visited by distance, then by index, and a node reached by two equally long
 * ways keeps the one from the lower index. Searching again from the route's first to its last node
 * therefore gives the same route.
 *
 * Every node is looked at to find the next one: the district has 31, too few for a heap to pay off.
 */
export function findRoute(world: WorldView, starts: readonly number[], ends: readonly number[]): Route {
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
    // Every world is connected, so an entrance is found before the nodes run out.
    visited[node] = 1;
    world.forEachNeighbour(node, (next, length) => {
      const d = distance[node]! + length;
      if (visited[next] === 1 || d > distance[next]! || (d === distance[next] && node > before[next]!)) return;
      distance[next] = d;
      before[next] = node;
    });
  }
}

/** The point `metres` along the route. */
export function pointAlong(world: WorldView, { nodes }: Route, metres: number): { readonly x: number; readonly y: number } {
  const at = (node: number): { readonly x: number; readonly y: number } => ({ x: world.nodeX(node), y: world.nodeY(node) });
  let left = metres;
  for (let i = 1; i < nodes.length; i++) {
    const [a, b] = [at(nodes[i - 1]!), at(nodes[i]!)];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const length = Math.sqrt(dx * dx + dy * dy);
    if (left < length) return { x: a.x + (dx * left) / length, y: a.y + (dy * left) / length };
    left -= length;
  }
  return at(nodes.at(-1)!);
}
