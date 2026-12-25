/**
 * The checks for every generated world (PHASE_2_PLAN.md §5.1). They see only the finished network,
 * not the board, so they also find a mistake in the generator.
 */
import type { WorldIssue, WorldView } from '@cityscape/world';

/** Two streets that do not meet are at least this far apart, in metres. */
const NEAREST = 1;
/** The front of a lot is at most this far from a street, in metres. Curves consist of straight pieces that begin elsewhere, so it is not exactly on it. */
const FRONT = 1;
/** The cosine of 60°, the smallest angle between two streets. */
const SHARPEST = 0.5;

interface Edge {
  /** The end in the west. */
  readonly a: number;
  readonly b: number;
  readonly ax: number;
  readonly ay: number;
  readonly bx: number;
  readonly by: number;
}

/** Every problem of the streets. `createWorld` has checked the rest: that they are connected, and no edge is there twice. */
export function checkStreets(world: WorldView): WorldIssue[] {
  const issues: WorldIssue[] = [];
  for (let n = 0; n < world.nodeCount; n++) {
    let count = 0;
    world.forEachNeighbour(n, () => (count += 1));
    if (count < 2 || count > 4) issues.push({ path: `nodes[${n}]`, message: `has ${count} streets, not 2 to 4` });
  }

  const edges = edgesOf(world);
  edges.forEach((e, i) => {
    // From west to east: once an edge begins too far in the east, all later ones do.
    for (let k = i + 1; k < edges.length && edges[k]!.ax < e.bx + NEAREST; k++) {
      const f = edges[k]!;
      const wrong = e.a === f.a || e.a === f.b || e.b === f.a || e.b === f.b ? tooSharp(e, f) : tooNear(e, f);
      if (wrong !== undefined) issues.push({ path: `edges ${e.a}-${e.b} and ${f.a}-${f.b}`, message: wrong });
    }
  });
  return issues;
}

/** Every lot that is turned inside out, or has no street at its front. */
export function checkLots(world: WorldView): WorldIssue[] {
  const issues: WorldIssue[] = [];
  const edges = edgesOf(world);
  const longest = edges.reduce((most, e) => Math.max(most, e.bx - e.ax), 0);
  const onStreet = (x: number, y: number): boolean => {
    // Only edges that begin between these two can be near. This finds the first one.
    let [low, high] = [0, edges.length];
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (edges[middle]!.ax < x - longest - FRONT) low = middle + 1;
      else high = middle;
    }
    for (let i = low; i < edges.length && edges[i]!.ax <= x + FRONT; i++) if (distance(edges[i]!, x, y) <= FRONT) return true;
    return false;
  };

  for (let lot = 0; lot < world.lotCount; lot++) {
    const points = Array.from({ length: world.lotPointCount(lot) }, (_, i) => ({ x: world.lotX(lot, i), y: world.lotY(lot, i) }));
    const leftTurns = points.every((b, i) => {
      const [a, c] = [points.at(i - 1)!, points[(i + 1) % points.length]!];
      return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0;
    });
    // Four corners that all turn to the left enclose an area above 0.
    if (!leftTurns) issues.push({ path: `lots[${lot}]`, message: 'has corners that do not turn to the left' });
    const [a, b] = [points[0]!, points[1]!];
    if (![0, 0.5, 1].every((part) => onStreet(a.x + (b.x - a.x) * part, a.y + (b.y - a.y) * part))) issues.push({ path: `lots[${lot}]`, message: 'has no street at its front' });
  }
  return issues;
}

/** All edges, sorted by their western end. */
function edgesOf(world: WorldView): Edge[] {
  const edges: Edge[] = [];
  for (let n = 0; n < world.nodeCount; n++) {
    world.forEachNeighbour(n, (other) => {
      if (n > other) return;
      const [a, b] = world.nodeX(n) <= world.nodeX(other) ? [n, other] : [other, n];
      edges.push({ a, b, ax: world.nodeX(a), ay: world.nodeY(a), bx: world.nodeX(b), by: world.nodeY(b) });
    });
  }
  return edges.sort((e, f) => e.ax - f.ax);
}

/** For two edges with a common node. */
function tooSharp(e: Edge, f: Edge): string | undefined {
  const [ex, ey, fx, fy] = [e.bx - e.ax, e.by - e.ay, f.bx - f.ax, f.by - f.ay];
  // Both directions point to the east. One of them turns around if the common node is its eastern end.
  const sign = e.a === f.a || e.b === f.b ? 1 : -1;
  const cosine = (sign * (ex * fx + ey * fy)) / Math.sqrt((ex * ex + ey * ey) * (fx * fx + fy * fy));
  return cosine > SHARPEST ? 'meet at less than 60°' : undefined;
}

/** For two edges without a common node. */
function tooNear(e: Edge, f: Edge): string | undefined {
  if (Math.min(e.ay, e.by) - NEAREST > Math.max(f.ay, f.by) || Math.min(f.ay, f.by) - NEAREST > Math.max(e.ay, e.by)) return undefined;
  // Which side of `g` a point is on.
  const side = (g: Edge, x: number, y: number): number => (g.bx - g.ax) * (y - g.ay) - (g.by - g.ay) * (x - g.ax);
  const crosses = (g: Edge, h: Edge): boolean => side(g, h.ax, h.ay) * side(g, h.bx, h.by) < 0;
  if (crosses(e, f) && crosses(f, e)) return 'cross without a junction';
  const nearest = Math.min(distance(e, f.ax, f.ay), distance(e, f.bx, f.by), distance(f, e.ax, e.ay), distance(f, e.bx, e.by));
  return nearest < NEAREST ? `are less than ${NEAREST} m apart` : undefined;
}

/** From the point to the nearest point of the edge. */
function distance({ ax, ay, bx, by }: Edge, x: number, y: number): number {
  const [dx, dy] = [bx - ax, by - ay];
  const part = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  const [px, py] = [ax + dx * part - x, ay + dy * part - y];
  return Math.sqrt(px * px + py * py);
}
