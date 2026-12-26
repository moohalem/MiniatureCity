/** How cars and buses turn: the front wheels lead, and the rear wheels only roll after them. */
import { describe, expect, it } from 'vitest';
import { Vector3, type BufferGeometry } from 'three';
import type { Point } from '../src/geometry.js';
import { makeModels, WHEELS } from '../src/models.js';
import { AXLES, LENGTH, MOST_STEER, Motion, REAR_STEER } from '../src/motion.js';
import { JOINT } from '../src/shape.js';
import type { CityPlan, State } from '../src/types.js';

/** From the crossing to the end of each street. */
const FAR = 150;
const [west, south, east, north] = [{ x: -FAR, y: 0 }, { x: 0, y: -FAR }, { x: FAR, y: 0 }, { x: 0, y: FAR }];
/** A street that goes off to the back, so that a turn into it is much sharper than a corner. */
const SHARP = 115;
const sharp = { x: FAR * Math.cos((SHARP * Math.PI) / 180), y: -FAR * Math.sin((SHARP * Math.PI) / 180) };
/** Another one, far away, that is a quarter of a circle of 60 m, in pieces of 3 m. */
const RADIUS = 60;
const bend = Array.from({ length: 33 }, (_, i) => ({ x: 1000 + RADIUS * Math.sin((i * Math.PI) / 64), y: RADIUS * (1 - Math.cos((i * Math.PI) / 64)) }));
const plan: Pick<CityPlan, 'streets' | 'lines' | 'crossings'> = {
  streets: [west, south, east, north, sharp].map((end) => ({ path: [end, { x: 0, y: 0 }], main: false })).concat({ path: bend, main: false }),
  lines: [],
  crossings: [{ streets: [west, south, east, north, sharp].map(({ x, y }) => [(x / FAR) * 8, (y / FAR) * 8] as const).map(([x, y]) => ({ zebra: [{ x: x - (y / 8) * 3.5, y: y + (x / 8) * 3.5 }, { x: x + (y / 8) * 3.5, y: y - (x / 8) * 3.5 }] })) }],
};
/** 8 m a second, and where the first street ends. */
const [SPEED, LINE] = [0.008, FAR - 11];

interface Pose extends Point {
  readonly angle: number;
  readonly steer: number;
  readonly way: number;
}

/** A point `along` metres in front of the middle, and `aside` metres to its left. */
const pointOf = ({ x, y, angle }: Pose, along: number, aside = 0): Point => ({ x: x + Math.cos(angle) * along - Math.sin(angle) * aside, y: y + Math.sin(angle) * along + Math.cos(angle) * aside });
/** From one point to the other, in the direction `angle` and to its left. */
const alongAndAside = (from: Point, to: Point, angle: number): readonly [number, number] => {
  const [dx, dy, c, s] = [to.x - from.x, to.y - from.y, Math.cos(angle), Math.sin(angle)];
  return [dx * c + dy * s, dy * c - dx * s];
};
const between = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Every picture of a drive, `step` ms in the city from one to the next. */
function drive(kind: 'car' | 'bus', line: number[], step: number, ...more: number[][]): Pose[] {
  const motion = new Motion(plan);
  motion.hear({ now: 0, complete: true, states: [line, ...more].map((points) => ({ kind, id: 1, from: points[2]!, does: 'moves', line: points }) as State) }, 0);
  const poses: Pose[] = [];
  for (let time = 0; time < (more.at(-1) ?? line).at(-1)!; time += step) {
    motion.moveTo(time);
    const { x, y, angle, steer, way, hidden } = motion.get(kind, 1)!;
    if (hidden === undefined) poses.push({ x, y, angle, steer, way });
  }
  return poses;
}

/** From the west over the crossing, and 100 m into the street that ends at `to`. */
function over(kind: 'car' | 'bus', to: Point, step = 16): Pose[] {
  const passes = LINE / SPEED;
  return drive(kind, [-FAR, 0, 0, LINE - FAR, 0, passes], step, [0, 0, passes, to.x * 0.9, to.y * 0.9, passes + (FAR * 0.9) / SPEED]);
}

/** How far the rear wheels are turned to the left. Only a bus steers with them, too. */
const rearOf = (kind: 'car' | 'bus', { steer }: Pose): number => (kind === 'bus' ? -REAR_STEER * Math.max(-MOST_STEER, Math.min(MOST_STEER, steer)) : 0);

/** What the wheels do from one picture to the next. */
function wheelsOf(kind: 'car' | 'bus', poses: readonly Pose[]) {
  const [rear, front] = AXLES[kind];
  return poses.slice(1).map((now, i) => {
    const last = poses[i]!;
    const angle = last.angle + between(last.angle, now.angle) / 2;
    const [rolls, slides] = alongAndAside(pointOf(last, rear), pointOf(now, rear), angle + (rearOf(kind, last) + rearOf(kind, now)) / 2);
    const ahead = alongAndAside(pointOf(last, front), pointOf(now, front), angle);
    return { now, rolls, slides, ahead, turns: between(last.angle, now.angle), step: Math.hypot(now.x - last.x, now.y - last.y), way: now.way - last.way };
  });
}

const TURNS = [
  ['a car to the right', 'car', south, -90],
  ['a car to the left', 'car', north, 90],
  ['a bus to the right', 'bus', south, -90],
  ['a bus to the left', 'bus', north, 90],
  ['a car in a sharp turn', 'car', sharp, -SHARP],
  ['a bus in a sharp turn', 'bus', sharp, -SHARP],
] as const;

describe.each(TURNS)('%s', (_, kind, to, degrees) => {
  const poses = over(kind, to);
  const wheels = wheelsOf(kind, poses);

  it('arrives in its lane, in the direction of the street', () => {
    expect(between(poses[0]!.angle, poses.at(-1)!.angle)).toBeCloseTo((degrees * Math.PI) / 180, 2);
    const [, aside] = alongAndAside({ x: 0, y: 0 }, poses.at(-1)!, poses.at(-1)!.angle);
    expect(aside).toBeCloseTo(-2, 1);
  });

  it('rolls on its rear wheels, which never slide to the side', () => {
    const slid = wheels.reduce((sum, { slides }) => sum + Math.abs(slides), 0);
    const rolled = wheels.reduce((sum, { rolls }) => sum + rolls, 0);
    // With both ends on the way, it was 8 m for a bus and 2.6 m for a car.
    expect(slid).toBeLessThan(0.3);
    expect(rolled).toBeGreaterThan(200);
    for (const { rolls } of wheels) expect(rolls).toBeGreaterThan(-0.001);
  });

  it('turns smoothly, and only where it drives', () => {
    // A bus and a car cannot turn on the spot.
    const sharpest = kind === 'bus' ? 0.3 : 0.45;
    for (const { turns, step } of wheels) expect(Math.abs(turns)).toBeLessThan(sharpest * step + 1e-6);
    // Never from one side to the other.
    for (const { turns } of wheels) expect(turns * Math.sign(degrees)).toBeGreaterThan(-1e-3);
  });

  it('steers with its front wheels to where they roll', () => {
    for (const { now, ahead: [along, aside], step } of wheels) if (step > 0.05) expect(Math.abs(between(Math.atan2(aside, along), now.steer))).toBeLessThan(0.03);
    const most = Math.max(...poses.map(({ steer }) => steer * Math.sign(degrees)));
    expect(most).toBeGreaterThan(0.25);
    expect(poses.at(-1)!.steer).toBeCloseTo(0, 2);
  });

  it('turns its wheels as far as it drives', () => {
    for (const { way, step } of wheels) expect(way).toBeCloseTo(step, 6);
  });

  it('takes nearly the same way at 30×', () => {
    // Half a second in the city for each picture.
    const fast = wheelsOf(kind, over(kind, to, 500));
    const nearest = (p: Point): number => Math.min(...poses.map((q) => Math.hypot(p.x - q.x, p.y - q.y)));
    for (const { now } of fast) expect(nearest(now)).toBeLessThan(0.8);
  });
});

it('a bus has its rear wheels further inside than its front wheels, and swings its rear end out', () => {
  const poses = over('bus', south);
  /** The least distance to the middle of the corner, around which it turns to the right. */
  const least = (along: number): number => Math.min(...poses.map((pose) => pointOf(pose, along)).map(({ x, y }) => Math.hypot(x + 11, y + 11)));
  expect(least(AXLES.bus[0])).toBeLessThan(least(AXLES.bus[1]) - 0.5);
  // Before the crossing, its left side is 0.75 m on the right of the middle. Its rear left corner goes further to the left than on a straight street.
  const corner = Math.max(...poses.filter(({ x }) => x < -8).map((pose) => pointOf(pose, -LENGTH.bus / 2, 1.25).y));
  expect(corner).toBeGreaterThan(-0.75 + 0.05);
  // And still not over the middle of the street.
  expect(corner).toBeLessThan(0);
  // The streets are too narrow for it, so its rear wheels still roll over the corner. Without their steering, it was 3.2 m, and with both ends on the way 2.8 m.
  const inside = poses.map((pose) => pointOf(pose, AXLES.bus[0], -1.08)).map(({ x, y }) => Math.min(-3.5 - x, -3.5 - y));
  expect(Math.max(...inside)).toBeLessThan(2.3);
});

describe.each(['car', 'bus'] as const)('a %s', (kind) => {
  it('drives straight on as before: in the middle of its lane, with straight wheels', () => {
    for (const { y, angle, steer } of over(kind, east)) {
      expect(y).toBeCloseTo(-2, 6);
      expect(Math.abs(angle) + Math.abs(steer)).toBeLessThan(1e-6);
    }
  });

  it('follows a long bend without sliding', () => {
    const ends = bend.map(({ x, y }, i) => [x, y, (i * RADIUS * Math.PI) / 64 / SPEED]);
    const wheels = wheelsOf(kind, drive(kind, ends.flat(), 16)).filter(({ step }) => step > 0.05);
    expect(wheels.length).toBeGreaterThan(400);
    for (const { slides, step } of wheels) expect(Math.abs(slides) / step).toBeLessThan(0.02);
    // On a circle, the front wheels are turned as far as the distance between the wheels says.
    const [rear, front] = AXLES[kind];
    const middle = wheels.slice(wheels.length / 2, wheels.length / 2 + 100);
    const steer = middle.reduce((sum, { now }) => sum + now.steer, 0) / middle.length;
    // The rear wheels of a bus do a part of it.
    const all = kind === 'bus' ? steer * (1 + REAR_STEER) : steer;
    expect(Math.abs(all - (front - rear) / (RADIUS + 2))).toBeLessThan(0.01);
  });
});

it('the wheels of the models are where the motion has them', () => {
  const { cars, bus } = makeModels();
  /** Where the joints of one kind are: along the car, and up. */
  const jointsOf = (shape: BufferGeometry, kind: number): Vector3[] => {
    const joints = shape.getAttribute('aJoint');
    return Array.from({ length: joints.count }, (_, i) => i).filter((i) => joints.getW(i) === kind).map((i) => new Vector3(joints.getX(i), joints.getY(i), joints.getZ(i)));
  };
  for (const [shape, [rear, front], radius, least, joint] of [...cars.map((shape, i) => [shape, AXLES.car, WHEELS.cars[i]!, 0.1, JOINT.wheel] as const), [bus, AXLES.bus, WHEELS.bus, 1e-5, JOINT.steeredRearWheel] as const]) {
    for (const [kind, at] of [[joint, rear], [JOINT.frontWheel, front]] as const) {
      const joints = jointsOf(shape, kind);
      expect(new Set(joints.map(({ z }) => Math.sign(z)))).toEqual(new Set([-1, 1]));
      for (const { x, y } of joints) {
        expect(Math.abs(x - at)).toBeLessThan(least);
        // It stands on the ground.
        expect(y).toBeCloseTo(radius, 5);
      }
    }
  }
});
