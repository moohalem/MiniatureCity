/** The way of somebody on foot in a world with streets: on the pavements, and over the zebra crossings when the lights allow it (PHASE_6_PLAN.md §5.2). */
import type { WorldView } from '@cityscape/world';
import { armTo, besideStop, pointBeside, type Arm, type Junction, type Lights } from './junctions.js';
import { nodeAfter } from './lines.js';
import { WALKING_SPEED, type Point } from './route.js';

/** Where a walk begins or ends. A stop is beside the street to `arm`, on the right of somebody who walks away from the crossing; a door is on one side of its street. */
export interface Place extends Point {
  readonly arm?: number;
  /** So many nodes of that street are between the crossing and the stop. */
  readonly passed?: number;
}

/** From `now` on, the points of the way with their times in ms: x, y, time, and again. Between two of them, people walk in a straight line. Two times at one place: they wait there. The zebra crossings on it are added to `zebras`. */
export type Pavement = (nodes: readonly number[], from: Place, to: Place, now: number, zebras?: Zebra[]) => number[];

/** A zebra crossing on a way, from the point with this number to the next one, at the crossing `node`. */
export interface Zebra {
  readonly point: number;
  readonly node: number;
}

/** Metres for each ms. */
export const SPEED = WALKING_SPEED / 1000;
/** Whoever needs the other side goes over a crossing with lights for it, unless that takes this many zebra crossings more. Then they go straight across at a door, not at a stop. */
const STRAIGHT_ACROSS = 9;
/** For a side that nobody can change to there. */
const NEVER = 99;
const [LEFT, RIGHT] = [0, 1];

export function createPavement(world: WorldView, junctions: readonly Junction[], lights: Lights): Pavement {
  // A walk with this many crossings is longer than any. The arrays are used again for each one.
  const [entered, left, node] = [[] as number[], [] as number[], [] as number[]];
  const cameFrom: [number[], number[]] = [[], []];
  const sides: number[] = [];

  /** The place of the corner where somebody walks who comes on this arm, on the left or the right as they see it. */
  const cornerIn = (count: number, arm: number, side: number): number => (side === LEFT ? (arm === 0 ? count : arm) - 1 : arm);
  /** The same for somebody who goes away on the arm. */
  const cornerOut = (count: number, arm: number, side: number): number => (side === LEFT ? arm : (arm === 0 ? count : arm) - 1);
  /** How many zebra crossings there are from one corner to another. */
  const between = (count: number, a: number, b: number): number => {
    const steps = b >= a ? b - a : b - a + count;
    return Math.min(steps, count - steps);
  };
  const sideOf = (place: Point, a: number, b: number): number => {
    const [ax, ay] = [world.nodeX(a), world.nodeY(a)];
    return (world.nodeX(b) - ax) * (place.y - ay) - (world.nodeY(b) - ay) * (place.x - ax) > 0 ? LEFT : RIGHT;
  };

  return (nodes, from, to, now, zebras) => {
    const points = [from.x, from.y, now];
    let [x, y, time] = [from.x, from.y, now];
    const go = (point: Point): void => {
      const [dx, dy] = [point.x - x, point.y - y];
      const metres = Math.sqrt(dx * dx + dy * dy);
      if (metres === 0) return;
      [x, y] = [point.x, point.y];
      time += metres / SPEED;
      points.push(x, y, time);
    };
    const last = nodes.length - 1;
    const isPlain = last === 0 && (from.arm === undefined || to.arm === undefined || from.arm === to.arm);
    if (isPlain) {
      go(to);
      return points;
    }

    // All crossings on the way, with the arm on which they are entered and left. A stop is on an arm of its crossing.
    let count = 0;
    const cross = (at: number, before: number, after: number): void => {
      node[count] = at;
      entered[count] = armTo(junctions[at]!, before);
      left[count] = armTo(junctions[at]!, after);
      count += 1;
    };
    const startsOnWay = from.arm !== undefined && from.arm === nodes[1];
    let endsOnWay = to.arm !== undefined && last > 0 && to.arm === nodes[last - 1];
    if (from.arm !== undefined && !startsOnWay) cross(nodes[0]!, from.arm, nodes[1] ?? to.arm!);
    // Whoever comes to a stop or leaves it on its street does not walk past the doors between it and its crossing.
    const [first, end] = [1 + (startsOnWay ? from.passed ?? 0 : 0), last - (endsOnWay ? to.passed ?? 0 : 0)];
    for (let i = first; i < end; i++) cross(nodes[i]!, nodes[i - 1]!, nodes[i + 1]!);
    if (to.arm !== undefined && !endsOnWay && last > 0) cross(nodes[last]!, nodes[last - 1]!, to.arm);

    // Between two stops on both sides of a street, they go past the second one to the zebra crossing, and back.
    if (from.arm !== undefined && endsOnWay && !node.slice(0, count).some((at) => junctions[at]!.hasLights)) {
      cross(nodes[last]!, to.arm!, to.arm!);
      endsOnWay = false;
    }

    // The side for each piece between two crossings, with as few zebra crossings as possible.
    const startSide = from.arm === undefined ? sideOf(from, nodes[0]!, nodes[1]!) : startsOnWay ? RIGHT : LEFT;
    const endSide = to.arm === undefined ? sideOf(to, nodes[last - 1]!, nodes[last]!) : endsOnWay ? LEFT : RIGHT;
    const [acrossAtStart, acrossAtEnd] = [from, to].map((place) => (place.arm === undefined ? STRAIGHT_ACROSS : NEVER)) as [number, number];
    let [onLeft, onRight] = startSide === LEFT ? [0, acrossAtStart] : [acrossAtStart, 0];
    for (let i = 0; i < count; i++) {
      const { arms: { length }, hasLights } = junctions[node[i]!]!;
      const cost = (side: number, next: number): number => {
        const zebras = between(length, cornerIn(length, entered[i]!, side), cornerOut(length, left[i]!, next));
        return zebras === 0 || hasLights ? zebras : NEVER;
      };
      const [ll, rl, lr, rr] = [onLeft + cost(LEFT, LEFT), onRight + cost(RIGHT, LEFT), onLeft + cost(LEFT, RIGHT), onRight + cost(RIGHT, RIGHT)];
      cameFrom[LEFT]![i] = ll <= rl ? LEFT : RIGHT;
      cameFrom[RIGHT]![i] = rr <= lr ? RIGHT : LEFT;
      [onLeft, onRight] = [Math.min(ll, rl), Math.min(lr, rr)];
    }
    if (endSide === LEFT) onRight += acrossAtEnd;
    else onLeft += acrossAtEnd;
    sides[count] = onLeft <= onRight ? LEFT : RIGHT;
    for (let i = count; i > 0; i--) sides[i - 1] = cameFrom[sides[i] as 0 | 1]![i - 1]!;

    const besideNode = (at: number, toward: number, side: number): Point => {
      const junction = junctions[at]!;
      const arm = junction.arms[armTo(junction, toward)]!;
      return pointBeside({ x: world.nodeX(at), y: world.nodeY(at) }, arm, 0, side === LEFT ? arm.aside : -arm.aside);
    };
    if (from.arm === undefined) go(besideNode(nodes[0]!, nodes[1]!, sides[0]!));
    for (let i = 0; i < count; i++) {
      const { arms, corners } = junctions[node[i]!]!;
      const { length } = arms;
      let corner = cornerIn(length, entered[i]!, sides[i]!);
      const goal = cornerOut(length, left[i]!, sides[i + 1]!);
      if (corner === goal) {
        go(corners[corner]!);
        continue;
      }
      const steps = goal >= corner ? goal - corner : goal - corner + length;
      const counterclockwise = steps <= length - steps;
      let crossed = entered[i]!;
      while (corner !== goal) {
        const next = counterclockwise ? (corner + 1) % length : (corner === 0 ? length : corner) - 1;
        const over = counterclockwise ? next : corner;
        // On the arm where they are already, the zebra crossing comes before the corner.
        if (over !== crossed) go(corners[corner]!);
        const arm: Arm = arms[over]!;
        go(counterclockwise ? arm.right : arm.left);
        const starts = lights.walk(node[i]!, time, (2 * arm.aside) / SPEED);
        if (starts > time) {
          time = starts;
          points.push(x, y, time);
        }
        zebras?.push({ point: points.length / 3 - 1, node: node[i]! });
        go(counterclockwise ? arm.left : arm.right);
        [corner, crossed] = [next, over];
      }
      if (crossed !== left[i]!) go(corners[corner]!);
    }
    if (to.arm === undefined) go(besideNode(nodes[last]!, nodes[last - 1]!, sides[count]! === LEFT ? RIGHT : LEFT));
    go(to);
    return points;
  };
}

/** Where people go in: the middle of the side of each building that faces the street. */
export const doorsOf = (world: WorldView): Place[] =>
  Array.from({ length: world.facilityCount }, (_, f) => ({ x: (world.footprintX(f, 0) + world.footprintX(f, 1)) / 2, y: (world.footprintY(f, 0) + world.footprintY(f, 1)) / 2 }));

/** The point of the pavement in front of each door, from which people go to it. */
export const inFrontOfDoors = (world: WorldView, doors: readonly Place[], junctions: readonly Junction[]): Point[] =>
  doors.map((door, f) => {
    const node = world.entrance(f, 0);
    const [here, { arms }] = [{ x: world.nodeX(node), y: world.nodeY(node) }, junctions[node]!];
    const [arm] = arms;
    if (arm === undefined) return door;
    const isLeft = arm.x * (door.y - here.y) - arm.y * (door.x - here.x) > 0;
    return pointBeside(here, arm, 0, isLeft ? arm.aside : -arm.aside);
  });

/** Where people wait at a stop: behind the crossing, on the right of the street on which the bus goes on. Under a train, it is one of the streets. */
export function stopBeside(world: WorldView, { arms }: Junction, line: number, stop: number): Place {
  const arm = arms[world.lineKind(line) === 'bus' ? armTo({ arms }, nodeAfter(world, line, world.stopAt(line, stop))) : 0]!;
  return { ...besideStop(arm, -arm.aside), arm: arm.to, passed: arm.stand.through.length };
}

/** Where somebody is at `time` who walks along these points. */
export function atTime(points: readonly number[], time: number): Point {
  // Whoever changes at a stop goes nowhere.
  if (points.length === 3) return { x: points[0]!, y: points[1]! };
  let i = 3;
  while (i < points.length - 3 && points[i + 2]! < time) i += 3;
  const [ax, ay, from, bx, by, to] = points.slice(i - 3, i + 3) as [number, number, number, number, number, number];
  const part = to === from ? 1 : Math.max(0, Math.min(1, (time - from) / (to - from)));
  return { x: ax + (bx - ax) * part, y: ay + (by - ay) * part };
}
