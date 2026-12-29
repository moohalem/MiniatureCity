/**
 * The streets as cars use them (PHASE_4_PLAN.md §4.3 and §5.1): how long a drive takes when they are empty, which crossing
 * comes next. The traffic itself is in `traffic.ts`.
 */
import { requireRange, type Duration } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { z } from 'zod';
import { createRoutes } from './route.js';

const positive = z.int().min(1);

/** The `traffic` section of the `core` pack. */
export const trafficSchema = z.strictObject({
  /** In km/h. */
  speed: z.strictObject({ mainStreet: positive, otherStreets: positive }),
  /** Minutes for getting into the car, and for parking it. */
  getIn: positive,
  park: positive,
  /** The longest walk between a car park and the building of the driver, in metres. */
  walk: positive,
  /** People drive if it saves at least this many minutes compared with walking. */
  mustSave: positive,
});
export type TrafficData = z.output<typeof trafficSchema>;

/**
 * Its points are pedestrian nodes: crossings, and the entrances where cars stand. An entrance lies on a street between two crossings.
 * All times are whole ms, and each piece of a street between two of these points is rounded up once. So the times of a way add up exactly.
 */
export interface Drives {
  /** The node of each crossing, from the lowest to the highest. A crossing has the number of its place here. */
  readonly crossings: readonly number[];
  /** The number of the crossing at a node; `undefined` for any other point. */
  crossingAt(node: number): number | undefined;
  /** How long the way between two points takes. On the same street it is the direct one, otherwise the fastest. */
  time(from: number, to: number): Duration;
  /** The next point on this way, a crossing or `to` itself, and the time until there. Of equally fast ways, it takes the crossing with the lowest number. */
  next(from: number, to: number): { readonly node: number; readonly time: Duration };
  /** The same, but it does not turn round: whoever came to `at` from `from` does not go back along the same street, if there is another one. */
  onward(from: number, at: number, to: number): { readonly node: number; readonly time: Duration };
  /** How long the way along the street takes from one of its nodes to another. */
  direct(from: number, to: number): Duration;
  /** The nodes from `from` to `to`, which are on the same street. */
  along(from: number, to: number): readonly number[];
  /** The whole street on which a car comes from `from` to `crossing`, from its other end. */
  streetTo(from: number, crossing: number): readonly number[];
}

export function createDrives(world: WorldView, speed: TrafficData['speed']): Drives {
  const streets = Array.from({ length: world.streetCount }, (_, s) => {
    const nodes = Array.from({ length: world.streetNodeCount(s) }, (_, i) => world.streetNode(s, i));
    let metres = 0;
    /** How far each node is from the first one, in metres. */
    const distance = nodes.map((node, i) => (metres += i === 0 ? 0 : between(world, nodes[i - 1]!, node)));
    return { nodes, distance, kmh: world.isMainStreet(s) ? speed.mainStreet : speed.otherStreets };
  });
  type Street = (typeof streets)[number];
  /** For each node, its streets: one, or all that end at a crossing. */
  const at = Array.from({ length: world.nodeCount }, (): Street[] => []);
  for (const street of streets) for (const node of street.nodes) at[node]!.push(street);
  const endsOf = ({ nodes }: Street): readonly [number, number] => [nodes[0]!, nodes.at(-1)!];
  /** The time from one of its nodes to another, the same in both directions. */
  const timeOn = ({ nodes, distance, kmh }: Street, a: number, b: number): number =>
    Math.ceil((Math.abs(distance[nodes.indexOf(a)]! - distance[nodes.indexOf(b)]!) * 3600) / kmh);
  const common = (a: number, b: number): Street | undefined => at[a]!.find((street) => at[b]!.includes(street));

  const crossings = streets.flatMap(endsOf).sort((a, b) => a - b).filter((node, i, all) => node !== all[i - 1]);
  const number = Array.from({ length: world.nodeCount }, (): number | undefined => undefined);
  crossings.forEach((node, crossing) => (number[node] = crossing));
  const neighbours = crossings.map((node) =>
    at[node]!
      .map((street) => ({ crossing: number[endsOf(street).find((end) => end !== node)!]!, time: timeOn(street, ...endsOf(street)) }))
      .sort((a, b) => a.crossing - b.crossing),
  );
  // The same search as for people on foot, with crossings for nodes and times for lengths. It remembers the times to each crossing.
  const routes = createRoutes({
    nodeCount: crossings.length,
    forEachNeighbour: (crossing, visit) => {
      for (const { crossing: other, time } of neighbours[crossing]!) visit(other, time);
    },
  });
  /** The crossings at which the way from or to a point begins or ends, with the time until there. */
  const exits = (node: number): { readonly crossing: number; readonly time: number }[] => {
    const crossing = number[node];
    if (crossing !== undefined) return [{ crossing, time: 0 }];
    const street = at[node]![0];
    requireRange(street !== undefined, `node ${node} is on no street for cars`);
    return endsOf(street!).map((end) => ({ crossing: number[end]!, time: timeOn(street!, node, end) })).sort((a, b) => a.crossing - b.crossing);
  };
  /** From a crossing to a point. Streets go both ways, so the times to a crossing are those from it. */
  const fromCrossing = (crossing: number, to: number): number => Math.min(...exits(to).map((end) => routes.length([end.crossing], [crossing]) + end.time));

  const next = (from: number, to: number): { node: number; time: Duration; left: number } => {
    const street = common(from, to);
    const direct = street && timeOn(street, from, to);
    const crossing = number[from];
    // From a crossing, the way along the street of the goal can be the longer one. From inside a street, there is no choice.
    if (direct !== undefined && (crossing === undefined || direct === fromCrossing(crossing, to))) return { node: to, time: direct as Duration, left: direct };
    const ways = (crossing === undefined ? exits(from) : neighbours[crossing]!).map((n) => ({ ...n, left: n.time + fromCrossing(n.crossing, to) }));
    const best = ways.reduce((a, b) => (b.left < a.left ? b : a));
    return { node: crossings[best.crossing]!, time: best.time as Duration, left: best.left };
  };
  const onward = (from: number, node: number, to: number): { node: number; time: Duration } => {
    const street = common(from, node)!;
    const best = next(node, to);
    if (number[node] === undefined) {
      // Inside a street, it goes on to the end that lies ahead.
      const { nodes } = street;
      const [a, b, goal] = [nodes.indexOf(from), nodes.indexOf(node), nodes.indexOf(to)];
      if (goal >= 0 && goal > b === b > a) return { node: to, time: timeOn(street, node, to) as Duration };
      const end = endsOf(street)[b > a ? 1 : 0];
      return { node: end, time: timeOn(street, node, end) as Duration };
    }
    if (!street.nodes.includes(best.node)) return best;
    const others = at[node]!.filter((other) => other !== street).map((other) => ({ end: endsOf(other).find((end) => end !== node)!, time: timeOn(other, ...endsOf(other)) }));
    if (others.length === 0) return best;
    const { end, time } = others.map((other) => ({ ...other, left: other.time + fromCrossing(number[other.end]!, to) })).reduce((a, b) => (b.left < a.left ? b : a));
    return { node: end, time: time as Duration };
  };
  const along = (from: number, to: number): readonly number[] => {
    const { nodes } = common(from, to)!;
    const [a, b] = [nodes.indexOf(from), nodes.indexOf(to)];
    return a <= b ? nodes.slice(a, b + 1) : nodes.slice(b, a + 1).reverse();
  };
  return {
    crossings,
    crossingAt: (node) => number[node],
    time: (from, to) => next(from, to).left as Duration,
    next: (from, to) => next(from, to),
    onward,
    direct: (from, to) => timeOn(common(from, to)!, from, to) as Duration,
    along,
    streetTo: (from, crossing) => along(endsOf(common(from, crossing)!).find((end) => end !== crossing)!, crossing),
  };
}

/** In metres. */
function between(world: WorldView, a: number, b: number): number {
  const [dx, dy] = [world.nodeX(b) - world.nodeX(a), world.nodeY(b) - world.nodeY(a)];
  return Math.sqrt(dx * dx + dy * dy);
}
