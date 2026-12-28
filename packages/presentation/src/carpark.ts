/** How a car gets from the street into its space in a car park, and out again (PHASE_7_PLAN.md §5.2). Pure functions; in metres and ms. */
import type { Point } from './geometry.js';
import type { Place } from './types.js';

export interface Pose extends Point {
  readonly angle: number;
}

/** From the middle of a car to its front, and to each of its axles. */
const [HALF, AXLE] = [2.2, 1.38];
/** The rear wheels turn on a circle this large. */
const RADIUS = 2.9;
/** On the lane, a car keeps so far away from the side to which it turns, and it turns so much early. So it stays clear of the cars beside its space. */
const [AWAY, EARLY] = [1.8, 0.3];
/** In metres for each ms: along the lane, and while it turns into or out of a space. And how long it stands before it goes the other way. */
const [LANE_SPEED, TURN_SPEED, STANDS] = [0.0035, 0.0014, 700];
const PIECE = 0.25;
/** A car that comes out waits so far before the edge, because people walk there to their cars. */
export const WAITS_INSIDE = 2.8;

/** Where the car is at each of these times, from 0 on. */
export interface Way {
  readonly steps: readonly { readonly at: number; readonly pose: Pose; readonly steer: number }[];
  readonly lasts: number;
}

/** A place in a car park, seen from the middle of the lane at the street: how far in, and on which side. */
function seenFromLane({ x, y }: Point, lane: Pose): { readonly far: number; readonly side: number; readonly beside: number } {
  const [c, s, dx, dy] = [Math.cos(lane.angle), Math.sin(lane.angle), x - lane.x, y - lane.y];
  const left = dy * c - dx * s;
  return { far: dx * c + dy * s, side: Math.sign(left), beside: Math.abs(left) };
}

/** Where a car on its way to or from this space passes the edge of the car park, and in which direction. */
export function edgeOf(place: Place & { readonly lane: Pose }, goesIn: boolean): Pose {
  const { lane } = place;
  const left = -AWAY * seenFromLane(place, lane).side;
  return { x: lane.x - Math.sin(lane.angle) * left, y: lane.y + Math.cos(lane.angle) * left, angle: lane.angle + (goesIn ? 0 : Math.PI) };
}

/** In: from the edge, where its front is, forwards into the space. Out: backwards onto the lane, and then forwards until it is `WAITS_INSIDE` before the edge. */
export function wayOf(place: Place & { readonly lane: Pose }, goesIn: boolean): Way {
  const { lane } = place;
  const { far, side, beside } = seenFromLane(place, lane);
  const [c, s] = [Math.cos(lane.angle), Math.sin(lane.angle)];
  const steps: { at: number; pose: Pose; steer: number }[] = [];
  let [at, last]: [number, Point | undefined] = [0, undefined];
  /** The rear wheels are `u` along the lane and `w` towards the space, and the car is turned by `turn` to it. */
  const go = (u: number, w: number, turn: number, steer: number, speed: number): void => {
    const [along, left] = [u + Math.cos(turn) * AXLE, (w + Math.sin(turn) * AXLE) * side];
    const pose = { x: lane.x + along * c - left * s, y: lane.y + along * s + left * c, angle: lane.angle + side * turn };
    if (last !== undefined) at += Math.hypot(pose.x - last.x, pose.y - last.y) / speed;
    steps.push({ at, pose, steer: steer * side });
    last = pose;
  };
  const run = (length: number, step: (part: number) => void): void => {
    const count = Math.max(1, Math.ceil(length / PIECE));
    for (let i = 0; i <= count; i++) step(i / count);
  };
  /** The way in turns before the space, and the way out behind it. */
  const way = goesIn ? -1 : 1;
  const [turns, deep, quarter, wheels] = [far + way * (EARLY + RADIUS), beside - AXLE, Math.PI / 2, Math.atan((2 * AXLE) / RADIUS)];
  const drive = (from: number, to: number, turn: number): void => run(Math.abs(to - from), (p) => go(from + (to - from) * p, -AWAY, turn, 0, LANE_SPEED));
  const arc = (part: number): void => go(turns - way * Math.sin(part * quarter) * RADIUS, -AWAY + (1 - Math.cos(part * quarter)) * RADIUS, goesIn ? part * quarter : Math.PI - part * quarter, wheels, TURN_SPEED);
  // The last metres straighten what it turned early.
  const straight = (part: number): void => go(far + way * EARLY * (1 - part * part * (3 - 2 * part)), RADIUS - AWAY + (deep - RADIUS + AWAY) * part, quarter, 0, TURN_SPEED);
  if (goesIn) {
    drive(-HALF - AXLE, turns, 0);
    run(RADIUS * quarter, arc);
    run(deep - RADIUS + AWAY, straight);
  } else {
    run(deep - RADIUS + AWAY, (part) => straight(1 - part));
    run(RADIUS * quarter, (part) => arc(1 - part));
    at += STANDS;
    drive(turns, HALF + AXLE + WAITS_INSIDE, Math.PI);
  }
  return { steps, lasts: at };
}

/** Where the car is `at` ms after it began. */
export function poseAt({ steps }: Way, at: number): { readonly pose: Pose; readonly steer: number } {
  let i = steps.findIndex((step) => step.at >= at);
  if (i < 0) i = steps.length - 1;
  const [a, b] = [steps[Math.max(0, i - 1)]!, steps[i]!];
  const part = b.at === a.at ? 1 : Math.max(0, (at - a.at) / (b.at - a.at));
  const mix = (p: number, q: number): number => p + (q - p) * part;
  return { pose: { x: mix(a.pose.x, b.pose.x), y: mix(a.pose.y, b.pose.y), angle: mix(a.pose.angle, b.pose.angle) }, steer: mix(a.steer, b.steer) };
}
