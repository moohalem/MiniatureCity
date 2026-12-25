/** How long cars take from crossing to crossing on empty streets, and which way they go (PHASE_4_PLAN.md §4.3 and §5.1). */
import type { Duration } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { createRoutes } from './route.js';

/** In km/h. */
export interface Speeds {
  readonly mainStreet: number;
  readonly otherStreets: number;
}

export interface Drives {
  /** The pedestrian node of each crossing, from the lowest to the highest. A crossing has the number of its place here. */
  readonly crossings: readonly number[];
  /** The time of the fastest way, in whole ms. The time of each street is rounded up once, so times add up exactly. */
  time(from: number, to: number): Duration;
  /** The crossing after `from` on the fastest way to `to`, which is another one. Of equally fast ways, it takes the crossing with the lowest number. */
  next(from: number, to: number): number;
}

export function createDrives(world: WorldView, speeds: Speeds): Drives {
  const streets = Array.from({ length: world.streetCount }, (_, s) => ({
    ends: [world.streetNode(s, 0), world.streetNode(s, world.streetNodeCount(s) - 1)] as const,
    time: Math.ceil((streetLength(world, s) * 3600) / (world.isMainStreet(s) ? speeds.mainStreet : speeds.otherStreets)),
  }));
  const crossings = streets.flatMap(({ ends }) => ends).sort((a, b) => a - b).filter((node, i, all) => node !== all[i - 1]);
  const neighbours = crossings.map((node) =>
    streets
      .filter(({ ends }) => ends.includes(node))
      .map(({ ends: [a, b], time }) => ({ crossing: crossings.indexOf(a === node ? b : a), time }))
      .sort((a, b) => a.crossing - b.crossing),
  );
  // The same search as for people on foot, with crossings for nodes and times for lengths. It remembers the times to each crossing.
  const routes = createRoutes({
    nodeCount: crossings.length,
    forEachNeighbour: (crossing, visit) => {
      for (const { crossing: other, time } of neighbours[crossing]!) visit(other, time);
    },
  });
  // Streets go both ways, so the times to a crossing are those from it.
  const time = (from: number, to: number): Duration => routes.length([to], [from]) as Duration;
  return {
    crossings,
    time,
    next: (from, to) => {
      const left = time(from, to);
      return neighbours[from]!.find((n) => n.time + time(n.crossing, to) === left)!.crossing;
    },
  };
}

/** In metres. */
function streetLength(world: WorldView, street: number): number {
  let length = 0;
  for (let i = 1; i < world.streetNodeCount(street); i++) {
    const [a, b] = [world.streetNode(street, i - 1), world.streetNode(street, i)];
    const [dx, dy] = [world.nodeX(b) - world.nodeX(a), world.nodeY(b) - world.nodeY(a)];
    length += Math.sqrt(dx * dx + dy * dy);
  }
  return length;
}
