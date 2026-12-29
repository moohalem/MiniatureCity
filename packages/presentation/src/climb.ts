/** How people come from the street to a platform and back, and past the stairs (PHASE_7_PLAN.md §5.3). Pure functions, in metres. */
import { distanceTo, type Point, type Strip } from './geometry.js';
import { EDGE, HALF_LONG, heightOn, INNER, inStation, onStair, RUN, TOP, WIDE } from './station.js';
import { PAVEMENT_WIDTH } from './style.js';
import type { Stair, Station } from './types.js';

/** A place on a way, `up` metres above the pavement. */
export interface Step extends Point {
  readonly up: number;
}

export interface Climb {
  readonly points: readonly Step[];
  /** How far each point is from the first one. Stairs count more, because nobody runs there. */
  readonly fars: readonly number[];
}

/** From the place below where the simulation has everybody who waits, to the door of a platform. */
export interface Platform {
  readonly station: Station;
  readonly stair: Stair;
  readonly way: readonly Step[];
}

/** Cutting a corner counts as so many metres. */
const CUTS = 30;
/** One metre of the stairs is as much work as so many on the street. */
const WORK = 1.3;
/** A station is at most so far from the place below. */
const REACH = 40;
/** On the side of the houses, people walk past the stairs, so far from the middle of the stairs: the ones on the left of the others, and the ones on the right. */
const PAST = [1.2, 1.95] as const;
/** From one person on a platform to the next, and from the train to the two rows. */
const [NEXT, ROWS] = [0.9, [1.15, 1.85]] as const;
const COLUMNS = Math.floor((2 * HALF_LONG - 4) / NEXT);

export function climbOf(points: readonly Step[]): Climb {
  const fars = [0];
  points.slice(1).forEach((b, i) => {
    const a = points[i]!;
    fars.push(fars[i]! + Math.hypot(b.x - a.x, b.y - a.y) * (a.up === b.up ? 1 : WORK));
  });
  return { points, fars };
}

/** Where somebody is who has come so far, and the direction of their way. */
export function stepAt({ points, fars }: Climb, far: number): Step & { readonly angle: number } {
  let i = 1;
  while (i < points.length - 1 && fars[i]! < far) i++;
  const [a, b] = [points[i - 1]!, points[i]!];
  const part = Math.max(0, Math.min(1, (far - fars[i - 1]!) / Math.max(1e-9, fars[i]! - fars[i - 1]!)));
  return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part, up: a.up + (b.up - a.up) * part, angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

/** The platform with the shortest way from a place below, on pavements and over zebra crossings. */
export function platformFrom(from: Point, stations: readonly Station[], roads: readonly Strip[], zebras: readonly (readonly [Point, Point])[]): Platform | undefined {
  const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
  const station = stations.find((one) => distance(one, from) < REACH);
  if (station === undefined) return undefined;
  const [near, crossings] = [roads.filter((road) => distanceTo(road, station) < 80), zebras.filter(([a]) => distance(a, station) < REACH)];
  const found = station.stairs.map((stair) => {
    const lane = ((PAST[0] + PAST[1]) / 2) * stair.inside;
    const seen = seenFrom(stair, from);
    const beside = isAlong(seen, 0) ? [onStair(stair, seen.along, lane)] : [];
    const nodes: readonly Point[] = [from, ...beside, ...crossings.flat(), onStair(stair, -2.6, lane), onStair(stair, RUN + 1.4, lane)];
    /** `more`: so far over the edge of the pavement. */
    const isClear = (a: Point, b: Point, more: number): boolean => {
      const pieces = Math.ceil(distance(a, b) * 2);
      return Array.from({ length: pieces + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / pieces, y: a.y + ((b.y - a.y) * i) / pieces })).every((p) => {
        const gap = near.reduce((least, road) => Math.min(least, distanceTo(road, p) - road.reach), Infinity);
        const { along, inside } = seenFrom(stair, p);
        const isIn = along > -1.8 && along < RUN + 0.3 && Math.abs(inside) < WIDE / 2 + 0.2;
        return gap > -0.1 && (distance(p, from) < 2 || (gap < PAVEMENT_WIDTH + more && !isIn));
      });
    };
    const isZebra = (a: Point, b: Point): boolean => crossings.some(([p, q]) => (p === a && q === b) || (p === b && q === a));
    // The shortest way through these points.
    const [fars, before, done] = [nodes.map((_, i) => (i === 0 ? 0 : Infinity)), nodes.map(() => 0), new Set<number>()];
    for (;;) {
      const i = fars.reduce((best, far, j) => (!done.has(j) && far < (fars[best] ?? Infinity) ? j : best), -1);
      if (i < 0 || i === nodes.length - 1) break;
      done.add(i);
      nodes.forEach((p, j) => {
        const a = nodes[i]!;
        const far = fars[i]! + distance(a, p) + 0.01;
        if (done.has(j) || far >= fars[j]!) return;
        // Houses can be right beside the pavement, so people cut a corner only if every other way is much longer.
        const cuts = isZebra(a, p) || isClear(a, p, -0.3) ? 0 : isClear(a, p, 0.5) ? CUTS : Infinity;
        if (far + cuts < fars[j]!) [fars[j], before[j]] = [far + cuts, i];
      });
    }
    const way: Point[] = [];
    for (let i = nodes.length - 1; i !== 0; i = before[i]!) way.unshift(nodes[i]!);
    return { stair, far: fars.at(-1)!, way: [from, ...way] };
  });
  const best = found.reduce<(typeof found)[number] | undefined>((a, b) => (b.far < (a?.far ?? Infinity) ? b : a), undefined);
  if (best === undefined) return undefined;
  const { stair, way } = best;
  const flight = [RUN, RUN / 2 + 0.7, RUN / 2 - 0.7, 0].map((far) => ({ ...onStair(stair, far, 0), up: heightOn(far) }));
  const above = [onStair(stair, -1, 0), inStation(station, stair.u, stair.side * (EDGE - 1.1))].map((p) => ({ ...p, up: TOP }));
  return { station, stair, way: [...[...way, onStair(stair, RUN + 1.4, 0)].map((p) => ({ x: p.x, y: p.y, up: 0 })), ...flight, ...above] };
}

/** Where the person with this number stands on a platform. The first ones stand next to the stairs. */
export function spotOn({ station, stair }: Platform, number: number): Step {
  const isFull = number >= 2 * COLUMNS;
  const column = Math.floor(number / 2) % COLUMNS;
  const all = Array.from({ length: COLUMNS }, (_, i) => (i - (COLUMNS - 1) / 2) * NEXT).sort((a, b) => Math.abs(a - stair.u) - Math.abs(b - stair.u));
  return { ...inStation(station, all[column]! + (isFull ? NEXT / 2 : 0), stair.side * (INNER + ROWS[number % 2]!)), up: TOP };
}

/** Next to the train, `part` of the way from one end of it to the other. */
export const besideTrain = ({ station, stair }: Platform, part: number): Step => ({ ...inStation(station, (2 * part - 1) * (HALF_LONG - 4), stair.side * (INNER + 0.4)), up: TOP });

/** Seen from the top of the stairs: how far down, and how far to the side of the houses. */
export function seenFrom({ top, way, inside }: Stair, { x, y }: Point): { readonly along: number; readonly inside: number } {
  const [dx, dy, c, s] = [x - top.x, y - top.y, Math.cos(way), Math.sin(way)];
  return { along: dx * c + dy * s, inside: (dy * c - dx * s) * inside };
}
const isAlong = ({ along, inside }: ReturnType<typeof seenFrom>, more: number): boolean => along > -2 - more && along < RUN + 0.6 + more && Math.abs(inside) < 2.6;

/** Whoever walks along stairs goes past them on the side of the houses: how far beside their line, and the line that they do not cross. */
export function pastStairs(stairs: readonly Stair[], place: Point, heading: number): { readonly goal: Point; readonly wall: (Point & { readonly away: number }) | undefined } | undefined {
  for (const stair of stairs) {
    if (Math.abs(place.x - stair.top.x) > 25 || Math.abs(place.y - stair.top.y) > 25) continue;
    const seen = seenFrom(stair, place);
    const same = Math.cos(heading - stair.way);
    if (!isAlong(seen, 2) || Math.abs(same) < 0.7) continue;
    const away = stair.way + (stair.inside * Math.PI) / 2;
    // Everybody keeps to the right.
    const isRight = same > 0 === stair.inside < 0;
    const far = PAST[isRight ? 1 : 0] - seen.inside;
    return { goal: { x: Math.cos(away) * far, y: Math.sin(away) * far }, wall: isAlong(seen, 0) ? { ...onStair(stair, 0, (WIDE / 2) * stair.inside), away } : undefined };
  }
  return undefined;
}
