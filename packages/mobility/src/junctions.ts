/**
 * The nodes of the streets as people and cars meet there (PHASE_6_PLAN.md §5.1 and §5.2): the streets that come together, the corners of the
 * pavements between them, the zebra crossings, and the program of the lights.
 */
import { KernelError } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { z } from 'zod';
import type { Light } from './ports.js';
import type { Point } from './route.js';

const positive = z.number().positive();
const forEachKind = z.strictObject({ mainStreet: positive, otherStreets: positive });

/** The `streets` section of the `cities` pack. Only a world with streets needs it. */
export const streetsSchema = z.strictObject({
  /** In metres: the width of the road, and that of the pavement on each side of it. */
  road: forEachKind,
  pavement: positive,
  /** For each direction. */
  lanes: z.strictObject({ mainStreet: z.int().min(1), otherStreets: z.int().min(1) }),
  /** Seconds between two cars in a lane at a crossing. */
  gap: positive,
  /** In seconds. Green for one direction, `clear`, green for the other, `clear`, and then `walk` for everybody on foot. */
  lights: z.strictObject({ cycle: positive, clear: positive, walk: positive }).refine(({ cycle, clear, walk }) => cycle > 2 * clear + walk, 'leaves no time for green'),
  /** What people expect because of the lights: how many times longer a walk and a drive take than without them, the wait of a bus at each crossing, and how much too early they want to be at a stop, in seconds. */
  expected: z.strictObject({ walk: z.number().min(1), drive: z.number().min(1), bus: z.int().min(0), early: z.int().min(0) }),
});
export type StreetsData = z.output<typeof streetsSchema>;

/** One of the streets at a node, seen from there. Its left and right are those of somebody who walks away from the node. */
export interface Arm {
  /** The next node on this street. */
  readonly to: number;
  readonly street: number;
  readonly main: boolean;
  /** The direction, one metre long. */
  readonly x: number;
  readonly y: number;
  /** From the middle of the street to the middle of its pavements, in metres. */
  readonly aside: number;
  /** From the middle of the street to the edge of the road, in metres. */
  readonly kerb: number;
  /** How far from the node the zebra crossing is, and its two ends in the middle of the pavements. */
  readonly zebra: number;
  /** How far from the node the first car waits. */
  readonly stopLine: number;
  /** How far from the node people wait for a bus that goes on here, and where it stands. */
  readonly bay: number;
  /** How far the next node is. */
  readonly length: number;
  readonly left: Point;
  readonly right: Point;
  /** Which of the two directions it belongs to: cars on all arms with the same number have green together. */
  readonly phase: 0 | 1;
}

/** The place of the arm to the next node `to`. */
export function armTo({ arms }: Pick<Junction, 'arms'>, to: number): number {
  for (let i = 0; i < arms.length; i++) if (arms[i]!.to === to) return i;
  throw new KernelError('range', `no street to node ${to}`);
}

export interface Junction {
  /** Counterclockwise. */
  readonly arms: readonly Arm[];
  /** For each arm, the corner of the pavements between its left side and the next arm. */
  readonly corners: readonly Point[];
  /** Three or more streets meet, so there are lights and zebra crossings. */
  readonly hasLights: boolean;
}

/** How far behind the zebra crossing the middle of a bus is that stands at a stop, in metres. */
const BAY = 10;

/** The point that is `along` metres from the node on the arm, and `toTheLeft` of the middle of the street. */
export const pointBeside = (node: Point, arm: Pick<Arm, 'x' | 'y'>, along: number, toTheLeft: number): Point => ({ x: node.x + arm.x * along - arm.y * toTheLeft, y: node.y + arm.y * along + arm.x * toTheLeft });

export function createJunctions(world: WorldView, { road, pavement }: StreetsData): Junction[] {
  const at = Array.from({ length: world.nodeCount }, (): Omit<Arm, 'zebra' | 'stopLine' | 'bay' | 'left' | 'right' | 'phase'>[] => []);
  const where = (node: number): Point => ({ x: world.nodeX(node), y: world.nodeY(node) });
  for (let street = 0; street < world.streetCount; street++) {
    const main = world.isMainStreet(street);
    const kerb = road[main ? 'mainStreet' : 'otherStreets'] / 2;
    const add = (node: number, to: number): void => {
      const [dx, dy] = [world.nodeX(to) - world.nodeX(node), world.nodeY(to) - world.nodeY(node)];
      const length = Math.sqrt(dx * dx + dy * dy);
      at[node]!.push({ to, street, main, x: dx / length, y: dy / length, aside: kerb + pavement / 2, kerb, length });
    };
    for (let i = 1; i < world.streetNodeCount(street); i++) {
      const [a, b] = [world.streetNode(street, i - 1), world.streetNode(street, i)];
      add(a, b);
      add(b, a);
    }
  }
  return at.map((unordered, node) => {
    const here = where(node);
    const isAbove = ({ x, y }: { x: number; y: number }): boolean => y > 0 || (y === 0 && x > 0);
    const arms = unordered.sort((a, b) => Number(isAbove(b)) - Number(isAbove(a)) || b.x * a.y - a.x * b.y);
    const hasLights = arms.length >= 3;
    // Two pavements meet where their middles cross. On a street that goes straight on, that is beside the node.
    const corners = arms.map((arm, i) => {
      const next = arms[(i + 1) % arms.length]!;
      const sine = arm.x * next.y - arm.y * next.x;
      if (Math.abs(sine) < 0.3) return pointBeside(here, arm, 0, arm.aside);
      return { x: here.x + (arm.x * next.aside + next.x * arm.aside) / sine, y: here.y + (arm.y * next.aside + next.y * arm.aside) / sine };
    });
    // The two arms that are most nearly opposite have green together. A third one has it alone.
    let [first, second, least] = [0, 1, Infinity];
    arms.forEach((a, i) => arms.slice(i + 1).forEach((b, k) => {
      const cosine = a.x * b.x + a.y * b.y;
      if (cosine < least) [first, second, least] = [i, i + 1 + k, cosine];
    }));
    return {
      hasLights,
      corners,
      arms: arms.map((arm, i) => {
        const along = (corner: Point): number => (corner.x - here.x) * arm.x + (corner.y - here.y) * arm.y;
        // Behind both corners, so that it goes straight across.
        const zebra = hasLights ? Math.max(0, along(corners[i]!), along(corners[(i + arms.length - 1) % arms.length]!)) : 0;
        return { ...arm, zebra, stopLine: hasLights ? zebra + pavement / 2 : 0, bay: Math.min(arm.length, zebra + BAY), left: pointBeside(here, arm, zebra, arm.aside), right: pointBeside(here, arm, zebra, -arm.aside), phase: i === first || i === second ? (0 as const) : (1 as const) };
      }),
    };
  });
}

/** The program of the lights. It is the same at every crossing and starts at another moment at each, so nothing is saved. All times are in ms. */
export interface Lights {
  /** The first moment from `time` on at which cars of this phase have green at the node. */
  green(node: number, phase: 0 | 1, time: number): number;
  /** The first moment from `time` on at which somebody can start to cross who takes `needs`, and is on the other side before the cars start. */
  walk(node: number, time: number, needs: number): number;
  /** Who has green at `time`. */
  at(node: number, time: number): Light;
}

export function createLights({ lights }: StreetsData): Lights {
  const [cycle, clear, walk] = [lights.cycle * 1000, lights.clear * 1000, lights.walk * 1000];
  const green = (cycle - walk) / 2 - clear;
  /** The first moment from `time` on that is in the part of the program from `from` on, `length` long. */
  const within = (node: number, time: number, from: number, length: number): number => {
    // 7919 is a prime number, so neighbours are far apart.
    const at = (time + node * 7919) % cycle;
    return at >= from && at < from + length ? time : time + ((from - at + cycle) % cycle);
  };
  return {
    green: (node, phase, time) => within(node, time, phase * (green + clear), green),
    at: (node, time) => {
      const isIn = (from: number, length: number): boolean => within(node, time, from, length) === time;
      return isIn(0, green) ? 0 : isIn(green + clear, green) ? 1 : isIn(cycle - walk, walk) ? 'walk' : 'nobody';
    },
    walk: (node, time, needs) => within(node, time, cycle - walk, Math.max(1, walk - needs)),
  };
}
