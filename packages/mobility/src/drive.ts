/**
 * The streets as cars use them (PHASE_4_PLAN.md §4.3 and §5.1): how long a drive takes when they are empty, which crossing
 * comes next, and where a car on the way is. The traffic itself is in `mobility.ts`.
 */
import { DetMap, requireRange, type Duration } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { z } from 'zod';
import { createRoutes, type Point } from './route.js';

const positive = z.int().min(1);

/** The `traffic` section of the `core` pack. */
export const trafficSchema = z.strictObject({
  /** In km/h. */
  speed: z.strictObject({ mainStreet: positive, otherStreets: positive }),
  /** Seconds between two cars at a crossing. */
  gap: positive,
  /** Minutes for getting into the car, and for parking it. */
  getIn: positive,
  park: positive,
  /** People drive if it saves at least this many minutes compared with walking. */
  mustSave: positive,
});
export type TrafficData = z.output<typeof trafficSchema>;

/** How far to the right of the middle of the street a car is drawn, in metres. */
const ASIDE = 2;
/** The place of a waiting car, with the gap to the one in front, in metres. */
const CAR_LENGTH = 7.5;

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

/** The length of the line through these nodes, in metres. */
export const lineLength = (world: WorldView, nodes: readonly number[]): number => nodes.reduce((sum, node, i) => (i === 0 ? 0 : sum + between(world, nodes[i - 1]!, node)), 0);

/** The point `metres` along the line through these nodes, a little to the right of it, so that a car does not drive through the people. */
export function onTheRight(world: WorldView, nodes: readonly number[], metres: number): Point {
  let left = metres;
  for (let i = 1; i < nodes.length; i++) {
    const [a, b] = [nodes[i - 1]!, nodes[i]!];
    const length = between(world, a, b);
    if (left > length && i < nodes.length - 1) {
      left -= length;
      continue;
    }
    const [x, y] = [(world.nodeX(b) - world.nodeX(a)) / length, (world.nodeY(b) - world.nodeY(a)) / length];
    const far = Math.min(left, length);
    return { x: world.nodeX(a) + x * far + y * ASIDE, y: world.nodeY(a) + y * far - x * ASIDE };
  }
  return { x: world.nodeX(nodes[0]!), y: world.nodeY(nodes[0]!) };
}

/** A car or a bus on the streets: it waits at the end of the street `waitsOn` and passes the crossing at `since`, or it has driven a part of `way`. */
export type Moving =
  | { readonly waitsOn: readonly number[]; readonly since: number }
  /** `joinsLine`: it stops behind those that wait at the end of its way. */
  | { readonly way: readonly number[]; readonly part: number; readonly joinsLine: boolean };

/** Where they all are. Those that wait at a crossing stand one behind the other, back from it, at most to the start of the street. One that comes stops behind them. */
export function placesOf(world: WorldView, all: readonly Moving[]): Point[] {
  /** How many wait in each line, by its crossing and the node before it. */
  const lines = new DetMap<number, number>();
  const lineAt = (street: readonly number[]): number => street.at(-2)! * world.nodeCount + street.at(-1)!;
  const places: Point[] = [];
  const waiting = all.flatMap((moving, i) => ('waitsOn' in moving ? [{ ...moving, i }] : []));
  for (const { waitsOn, i } of waiting.sort((a, b) => a.since - b.since || a.i - b.i)) {
    const before = lines.get(lineAt(waitsOn)) ?? 0;
    lines.set(lineAt(waitsOn), before + 1);
    places[i] = onTheRight(world, waitsOn, Math.max(0, lineLength(world, waitsOn) - before * CAR_LENGTH));
  }
  all.forEach((moving, i) => {
    if ('waitsOn' in moving) return;
    const { way, part, joinsLine } = moving;
    const length = lineLength(world, way);
    const inFront = joinsLine ? (lines.get(lineAt(way)) ?? 0) : 0;
    places[i] = onTheRight(world, way, Math.max(0, Math.min(length * part, length - inFront * CAR_LENGTH)));
  });
  return places;
}
