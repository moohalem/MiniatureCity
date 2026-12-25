/** The lines of public transport of a generated city (PHASE_5_PLAN.md §4.1 and §4.2): a bus along the main street, and those that its size lists. */
import type { LineKind, WorldParts } from '@cityscape/world';
import { round, type Point } from './board.js';
import type { CitySize } from './characters.js';

/** About how far apart the stops of a bus are, in metres. */
const STOP_DISTANCE = 400;

/** How fast cars drive, in km/h. */
export interface StreetSpeed {
  readonly mainStreet: number;
  readonly otherStreets: number;
}

type Line = NonNullable<WorldParts['lines']>[number];
type Streets = NonNullable<WorldParts['streets']>;

export function createLines(nodes: readonly Point[], streets: Streets, speed: StreetSpeed, lines: CitySize['lines']): Line[] {
  const length = (way: readonly number[]): number => way.slice(1).reduce((sum, node, i) => sum + distance(nodes[way[i]!]!, nodes[node]!), 0);
  /** For each crossing, the streets that begin there, away from it. Other nodes have none. */
  const away = nodes.map((): { nodes: readonly number[]; end: number; time: number }[] => []);
  for (const { nodes: way, main } of streets) {
    const time = length(way) / (main ? speed.mainStreet : speed.otherStreets);
    for (const nodesAway of [way, [...way].reverse()]) away[nodesAway[0]!]!.push({ nodes: nodesAway, end: nodesAway.at(-1)!, time });
  }
  const crossings = nodes.map((_, node) => node).filter((node) => away[node]!.length > 0);

  /** The fastest way by car, as nodes. Of equally fast ones, it takes the crossing that was found first. */
  const drive = (from: number, to: number): number[] => {
    const time = nodes.map(() => Infinity);
    const cameBy: (readonly number[])[] = [];
    const open = [from];
    time[from] = 0;
    while (open.length > 0) {
      const nearest = open.reduce((best, node, i) => (time[node]! < time[open[best]!]! ? i : best), 0);
      const [node] = open.splice(nearest, 1) as [number];
      if (node === to) break;
      for (const street of away[node]!) {
        const arrival = time[node]! + street.time;
        if (arrival >= time[street.end]!) continue;
        if (time[street.end] === Infinity) open.push(street.end);
        time[street.end] = arrival;
        cameBy[street.end] = street.nodes;
      }
    }
    const way = [to];
    while (way[0] !== from) way.unshift(...cameBy[way[0]!]!.slice(0, -1));
    return way;
  };

  const [xs, ys] = [crossings.map((node) => nodes[node]!.x), crossings.map((node) => nodes[node]!.y)];
  const [west, east, south, north] = [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b)), ys.reduce((a, b) => Math.min(a, b)), ys.reduce((a, b) => Math.max(a, b))];
  /** The crossing nearest to a place, which goes from 0 to 1 in both directions. */
  const crossingAt = ([x, y]: readonly [number, number]): number => {
    const place = { x: west + x * (east - west), y: south + y * (north - south) };
    return crossings.reduce((best, node) => (distance(nodes[node]!, place) < distance(nodes[best]!, place) ? node : best));
  };

  /** There and back. `stops` are places in the way there, and its two ends are among them. */
  const thereAndBack = (kind: LineKind, there: readonly number[], stops: readonly number[]): Line => {
    const way = [...there, ...there.slice(0, -1).reverse()];
    const all = [...stops, ...stops.slice(0, -1).reverse().map((at) => way.length - 1 - at)];
    return { kind, path: way.map((node) => ({ ...nodes[node]!, node })), stops: all.map((at) => ({ at, node: way[at]! })) };
  };
  const bus = (there: readonly number[]): Line => {
    const metres = there.map((_, i) => length(there.slice(0, i + 1)));
    const parts = Math.max(1, round(metres.at(-1)! / STOP_DISTANCE));
    /** The places of the crossings in the way. */
    const places = there.map((_, i) => i).filter((i) => away[there[i]!]!.length > 0);
    const stops = Array.from({ length: parts + 1 }, (_, k) => {
      const wanted = (k * metres.at(-1)!) / parts;
      return places.reduce((best, i) => (Math.abs(metres[i]! - wanted) < Math.abs(metres[best]! - wanted) ? i : best));
    });
    return thereAndBack('bus', there, stops);
  };

  // The pieces of the main street are in order, from west to east.
  const main = streets.filter((street) => street.main).flatMap((street, k) => street.nodes.slice(k === 0 ? 0 : 1));
  return [
    bus(main),
    ...lines.map(({ kind, passes }) => {
      const points = passes.map(crossingAt);
      if (kind === 'train') return thereAndBack(kind, points, points.map((_, i) => i));
      return bus(points.slice(1).reduce((way, to) => [...way, ...drive(way.at(-1)!, to).slice(1)], [points[0]!]));
    }),
  ];
}

function distance(a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  return Math.sqrt(dx * dx + dy * dy);
}
