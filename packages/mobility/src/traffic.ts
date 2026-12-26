/**
 * How cars and buses pass the crossings (PHASE_6_PLAN.md §5.1), and where they are between them. At a crossing with lights, a car learns when it may pass: as soon as
 * its street has green and its lane is free. Who turns left also waits for a gap between those who come the other way.
 */
import { DetMap } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import type { Drives } from './drive.js';
import { armTo, pointBeside, type Arm, type Junction, type Lights, type StreetsData } from './junctions.js';
import type { Point } from './route.js';

/** How far to the right of the middle of the street a car is drawn in the first lane, and how wide a lane is, in metres. */
const [ASIDE, LANE] = [2, 3];
/** The place of a waiting car, with the gap to the one in front, in metres. */
const CAR_LENGTH = 7.5;
/** The cosine of the smallest turn to the left that crosses the way of those who come the other way: 45 degrees. */
const STRAIGHT = Math.SQRT1_2;

/** A line of cars at a crossing, on one of its streets. `way` is the street, until the point where the first one waits. */
export interface CarLine {
  /** It has a number, which is its row in the table of the crossings. */
  readonly row: number;
  readonly lanes: number;
  readonly way: readonly Point[];
}

/** A car or a bus on the streets: it waits in a line and passes the crossing at `since`, or it has driven a part of `way`. */
export type Moving =
  | { readonly waitsIn: CarLine; readonly since: number }
  /** `joins`: it comes to this line at `at`, and stops behind those that are there or come before it. */
  | { readonly way: readonly Point[]; readonly part: number; readonly joins?: CarLine; readonly at?: number };

export interface Traffic {
  /** How many streets end at crossings, which is the number of lines. */
  readonly lineCount: number;
  /** The line at `crossing` for somebody who comes from the node `from` on the same street. */
  lineAt(from: number, crossing: number): CarLine;
  /** When somebody who comes to `crossing` at `now` can pass it, from the node `from` to the node `to`, which are on streets that end there. The next one waits for them. */
  pass(from: number, crossing: number, to: number, now: number): number;
  /** The way from `from` to `to` on the same street. Whoever waited at a crossing begins where the first one waits, on the street to `cameFrom`, and the way ends where the first one waits at the next crossing. */
  way(cameFrom: number, from: number, to: number): readonly Point[];
}

export function createTraffic(world: WorldView, drives: Drives, junctions: readonly Junction[], lights: Lights, { lanes, gap }: StreetsData, free: { get(line: number): number; set(line: number, time: number): void }): Traffic {
  const pointOf = (node: number): Point => ({ x: world.nodeX(node), y: world.nodeY(node) });
  /** For each crossing, the number of its first line. */
  const first: number[] = [];
  let lineCount = 0;
  for (const node of drives.crossings) {
    first.push(lineCount);
    lineCount += junctions[node]!.arms.length;
  }
  const lanesOf = ({ main }: Arm): number => lanes[main ? 'mainStreet' : 'otherStreets'];
  /** The arm at a crossing of the street that leads to another of its nodes. */
  const armOf = (crossing: number, other: number): number => armTo(junctions[crossing]!, drives.along(crossing, other)[1]!);
  const isLeft = (from: Arm, to: Arm): boolean => from.y * to.x - from.x * to.y > 0 && -(from.x * to.x + from.y * to.y) < STRAIGHT;
  const stopPoint = (crossing: number, arm: Arm): Point => pointBeside(pointOf(crossing), arm, Math.min(arm.stopLine, arm.length), 0);

  return {
    lineCount,
    lineAt: (from, crossing) => {
      const arm = armOf(crossing, from);
      const nodes = drives.streetTo(from, crossing);
      return { row: first[drives.crossingAt(crossing)!]! + arm, lanes: lanesOf(junctions[crossing]!.arms[arm]!), way: [...nodes.slice(0, -1).map(pointOf), stopPoint(crossing, junctions[crossing]!.arms[arm]!)] };
    },
    pass: (from, crossing, to, now) => {
      const { arms, hasLights } = junctions[crossing]!;
      const row = first[drives.crossingAt(crossing)!]!;
      const [own, out] = [armOf(crossing, from), armOf(crossing, to)];
      const arm = arms[own]!;
      const between = (gap * 1000) / lanesOf(arm);
      const opposite = hasLights ? arms.findIndex((other, i) => i !== own && other.phase === arm.phase) : -1;
      const waitsForOthers = opposite >= 0 && out !== opposite && out !== own && isLeft(arm, arms[out]!);
      let passes = Math.max(now, free.get(row + own), waitsForOthers ? free.get(row + opposite) : 0);
      if (hasLights) passes = lights.green(crossing, arm.phase, passes);
      free.set(row + own, passes + between);
      if (waitsForOthers) free.set(row + opposite, Math.max(free.get(row + opposite), passes + between));
      return passes;
    },
    way: (cameFrom, from, to) => {
      const points = drives.along(from, to).map(pointOf);
      if (cameFrom !== from && drives.crossingAt(from) !== undefined) points.unshift(stopPoint(from, junctions[from]!.arms[armOf(from, cameFrom)]!));
      if (from !== to && drives.crossingAt(to) !== undefined) points[points.length - 1] = stopPoint(to, junctions[to]!.arms[armOf(to, from)]!);
      return points;
    },
  };
}

const between = (a: Point, b: Point): number => Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
/** The length of the line through these points, in metres. */
export const lineLength = (points: readonly Point[]): number => points.reduce((sum, point, i) => (i === 0 ? 0 : sum + between(points[i - 1]!, point)), 0);

/** The point `metres` along the line through these points, and `aside` metres to the right of it, so that a car does not drive through those that come the other way. */
export function onTheRight(points: readonly Point[], metres: number, aside = ASIDE): Point {
  let left = metres;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const length = between(a, b);
    if (length === 0 || (left > length && i < points.length - 1)) {
      left -= length;
      continue;
    }
    const [x, y] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const far = Math.min(left, length);
    return { x: a.x + x * far + y * aside, y: a.y + y * far - x * aside };
  }
  return points[0]!;
}

/** Where they all are. Those that wait at a crossing stand one behind the other in their lanes, back from it, at most to the start of the street. Whoever comes stops behind them, and behind those who come before. */
export function placesOf(all: readonly Moving[]): Point[] {
  /** How many are in each line. */
  const waiting = new DetMap<number, number>();
  const places: Point[] = [];
  const inLines = all.flatMap((moving, i) => ('waitsIn' in moving ? [{ ...moving, i }] : []));
  for (const { waitsIn: { row, lanes, way }, i } of inLines.sort((a, b) => a.since - b.since || a.i - b.i)) {
    const before = waiting.get(row) ?? 0;
    waiting.set(row, before + 1);
    places[i] = onTheRight(way, Math.max(0, lineLength(way) - Math.floor(before / lanes) * CAR_LENGTH), ASIDE + (before % lanes) * LANE);
  }
  const driving = all.flatMap((moving, i) => ('way' in moving ? [{ ...moving, i }] : []));
  for (const { way, part, joins, i } of driving.sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || a.i - b.i)) {
    const length = lineLength(way);
    const before = joins ? (waiting.get(joins.row) ?? 0) : 0;
    if (joins) waiting.set(joins.row, before + 1);
    places[i] = onTheRight(way, Math.max(0, Math.min(length * part, length - Math.floor(before / (joins?.lanes ?? 1)) * CAR_LENGTH)));
  }
  return places;
}
