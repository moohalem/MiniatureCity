/**
 * The shapes of people, cars, buses and trains, after those of Version 1. They are made in Version 1's units of 3 m, stand on the ground around
 * the middle of what they show, and look to the front.
 */
import type { BufferGeometry } from 'three';
import type { Colour } from './batch.js';
import { STAGE } from './concert.js';
import { AXLES, LENGTH } from './motion.js';
import { JOINT, PAINT, Shape, type At } from './shape.js';

const UNIT = 3;
/** Version 1's people are a little small. */
const PERSON = 3.3;
/** Of a person with the size 1, in metres: the thigh, and from the knee to the ground. */
export const [THIGH, SHIN] = [0.12 * PERSON, 0.13 * PERSON];
/** The length of a wagon in metres. A train has as many as fit on its length. */
export const WAGON = 15;
/** The radius of a wheel with the size 1, in Version 1's units. */
const WHEEL = 0.115;
/** Of a bus: the size of its wheels. */
const BUS_WHEEL = 1.22;

const [BLACK, RIM, WHITE]: Colour[] = [[0.05, 0.05, 0.055], [0.55, 0.56, 0.58], [0.86, 0.86, 0.84]];
const [SHOE, PLATE]: Colour[] = [[0.13, 0.11, 0.1], [0.85, 0.84, 0.75]];
const SIDES = [-1, 1] as const;
const mix = (a: number, b: number, part: number): number => a + (b - a) * part;

/** The rear and front end at a height, and half of the width there. */
type Edge = readonly [rear: number, front: number, up: number, wide: number];
interface CarModel {
  /** The body, from the back to the front: where, its lower and upper edge, and half of its width. */
  readonly body: readonly (readonly [number, number, number, number])[];
  /** The lower and the upper edge of the windows. */
  readonly glass: readonly [Edge, Edge];
  /** The posts between the windows, as parts of their length. */
  readonly posts: readonly number[];
  readonly axles: readonly [number, number];
  readonly wheel: number;
}

const CARS: readonly CarModel[] = [
  {
    body: [[-0.75, 0.14, 0.27, 0.265], [-0.725, 0.1, 0.3, 0.3], [-0.55, 0.085, 0.315, 0.32], [-0.2, 0.08, 0.312, 0.327], [0.25, 0.08, 0.305, 0.327], [0.52, 0.085, 0.28, 0.317], [0.69, 0.1, 0.25, 0.295], [0.745, 0.125, 0.215, 0.255]],
    glass: [[-0.53, 0.3, 0.302, 0.288], [-0.34, 0.06, 0.455, 0.232]], posts: [0.16, 0.53], axles: [-0.46, 0.47], wheel: 1,
  },
  {
    body: [[-0.66, 0.14, 0.29, 0.27], [-0.635, 0.1, 0.32, 0.3], [-0.5, 0.085, 0.335, 0.317], [-0.1, 0.08, 0.33, 0.322], [0.25, 0.08, 0.322, 0.322], [0.5, 0.085, 0.295, 0.312], [0.65, 0.1, 0.26, 0.29], [0.7, 0.13, 0.22, 0.25]],
    glass: [[-0.63, 0.34, 0.318, 0.282], [-0.5, 0.1, 0.49, 0.236]], posts: [0.22, 0.57], axles: [-0.43, 0.45], wheel: 0.97,
  },
  {
    body: [[-0.75, 0.16, 0.34, 0.29], [-0.725, 0.12, 0.375, 0.318], [-0.55, 0.105, 0.385, 0.335], [-0.1, 0.1, 0.382, 0.34], [0.3, 0.1, 0.375, 0.34], [0.55, 0.105, 0.355, 0.33], [0.7, 0.12, 0.325, 0.31], [0.745, 0.15, 0.28, 0.275]],
    glass: [[-0.71, 0.34, 0.37, 0.302], [-0.62, 0.14, 0.555, 0.256]], posts: [0.27, 0.6], axles: [-0.47, 0.48], wheel: 1.12,
  },
];

/** Four wheels on the rear and the front axle, `half` metres from the middle to each side. */
function wheels(shape: Shape, axles: readonly number[], half: number, size: number, rear: number = JOINT.wheel): void {
  const r = WHEEL * size;
  for (const [i, x] of axles.entries()) {
    for (const side of SIDES) {
      shape.joint(i === 0 ? rear : JOINT.frontWheel, x, r, side * half).paint(PAINT.own, BLACK).turn(x, r, [[r * 0.94, side * (half - 0.045)], [r, side * (half - 0.034)], [r, side * (half + 0.034)], [r * 0.94, side * (half + 0.045)]], 16);
      shape.paint(PAINT.own, RIM).turn(x, r, [[r * 0.66, side * (half + 0.046)], [r * 0.6, side * (half + 0.04)]], 10);
      shape.paint(PAINT.own, BLACK);
      for (let k = 0; k < 5; k++) {
        const [c, s] = [Math.cos((k + 0.5) * 1.2566), Math.sin((k + 0.5) * 1.2566)];
        shape.box(x + c * r * 0.42, r + s * r * 0.42, side * (half + 0.046), r * 0.22, r * 0.22, 0.006);
      }
      shape.joint(JOINT.none);
    }
  }
}

function car({ body, glass: [low, high], posts, axles, wheel }: CarModel): BufferGeometry {
  const shape = new Shape();
  const at = (x: number): readonly [number, number, number, number] => {
    const i = Math.max(1, body.findIndex(([far]) => far >= x));
    const [a, b] = [body[i - 1]!, body[i]!];
    return a.map((n, k) => mix(n, b[k]!, (x - a[0]) / (b[0] - a[0]))) as unknown as readonly [number, number, number, number];
  };
  /** Half of the body across, from the bottom to the top. */
  const half = ([x, bottom, top, wide]: readonly [number, number, number, number], side: number): At[] =>
    ([[0.88, 0], [0.975, 0.14], [1, 0.45], [0.985, 0.72], [0.94, 0.92], [0.84, 1]] as const).map(([w, h]) => [x, bottom + (top - bottom) * h, side * wide * w]);
  shape.paint(PAINT.body).loft(body.map((s) => [...half(s, 1), [s[0], s[2] + 0.006, 0] as At, ...half(s, -1).reverse()]));
  const [rear, front] = [body[0]!, body.at(-1)!];
  const widest = Math.max(...body.map(([, , , wide]) => wide));
  shape.paint(PAINT.own, BLACK).box(0, 0.085, 0, front[0] * 1.85, 0.05, widest * 1.7);
  const ring = ([back, ahead, up, wide]: Edge, corner = 0.04): At[] =>
    ([[back + corner * 0.4, corner - wide], [back + corner, -wide], [ahead - corner, -wide], [ahead, corner - wide], [ahead + 0.012, 0], [ahead, wide - corner], [ahead - corner, wide], [back + corner, wide], [back + corner * 0.4, wide - corner]] as const).map(([x, z]) => [x, up, z]);
  shape.paint(PAINT.glass).loft([ring(low), ring(high)], false);
  const [back, ahead, up, wide] = high;
  shape.paint(PAINT.body).loft([ring([back - 0.012, ahead + 0.012, up - 0.008, wide + 0.006]), ring([back - 0.004, ahead + 0.004, up + 0.01, wide]), ring([back + 0.05, ahead - 0.05, up + 0.02, wide - 0.05])]);
  for (const side of SIDES) {
    const post = (part: number, thick: number): void => void shape.bar([mix(low[0] + 0.02, low[1] - 0.015, part), low[2] - 0.01, side * (low[3] - 0.004)], [mix(back + 0.02, ahead - 0.012, part), up, side * (wide - 0.004)], thick);
    shape.paint(PAINT.body);
    post(0, 0.034);
    post(1, 0.024);
    shape.paint(PAINT.own, BLACK);
    for (const part of posts) post(part, 0.018);
    for (const part of [low[0] + 0.17, mix(low[0], low[1], 0.53), low[1] - 0.07]) {
      const [x, bottom, top, w] = at(part);
      shape.box(x, mix(bottom, top, 0.52), side * w * 0.985, 0.006, (top - bottom) * 0.74, 0.014);
    }
    for (const x of axles) shape.turn(x, WHEEL * wheel, [[WHEEL * wheel + 0.022, side * (at(x)[3] - 0.08)], [WHEEL * wheel + 0.022, side * (at(x)[3] + 0.002)]], 14);
    shape.bar([low[1] - 0.1, low[2] + 0.02, side * (low[3] - 0.01)], [low[1] - 0.1, low[2] + 0.02, side * (widest + 0.03)], 0.012);
    shape.paint(PAINT.body).box(low[1] - 0.1, low[2] + 0.034, side * (widest + 0.04), 0.036, 0.04, 0.056);
    shape.paint(PAINT.headlight, [0.92, 0.93, 0.9]).box(front[0] - 0.024, mix(front[1], front[2], 0.72), side * front[3] * 0.8, 0.07, 0.044, front[3] * 0.42);
    shape.paint(PAINT.tailLight, [0.6, 0.05, 0.04]).box(rear[0] + 0.026, mix(rear[1], rear[2], 0.74), side * rear[3] * 0.82, 0.07, 0.05, rear[3] * 0.42);
  }
  shape.paint(PAINT.own, BLACK).box(front[0] - 0.02, mix(front[1], front[2], 0.5), 0, 0.05, 0.05, front[3] * 0.95);
  shape.box(front[0] - 0.03, front[1] - 0.012, 0, 0.07, 0.04, front[3] * 1.75).box(rear[0] + 0.03, rear[1] - 0.012, 0, 0.07, 0.045, rear[3] * 1.8);
  shape.paint(PAINT.own, PLATE).box(front[0] + 0.007, front[1] - 0.004, 0, 0.006, 0.028, 0.12).box(rear[0] - 0.003, mix(rear[1], rear[2], 0.42), 0, 0.008, 0.03, 0.13);
  wheels(shape, axles, 0.291, wheel);
  return shape.geometry(UNIT);
}

/** From far away: the body, the windows and the roof. */
function farCar(): BufferGeometry {
  const shape = new Shape();
  shape.paint(PAINT.body).loft([[-0.74, 0.12, 0.29, 0.3], [0.1, 0.12, 0.31, 0.32], [0.74, 0.12, 0.23, 0.28]].map(([x, low, high, wide]): At[] => [[x!, low!, -wide!], [x!, high!, -wide!], [x!, high!, wide!], [x!, low!, wide!]]));
  const ring = (back: number, front: number, up: number, wide: number): At[] => [[back, up, -wide], [front, up, -wide], [front, up, wide], [back, up, wide]];
  shape.paint(PAINT.glass).loft([ring(-0.57, 0.31, 0.29, 0.29), ring(-0.4, 0.08, 0.46, 0.24)], false);
  shape.paint(PAINT.body).box(-0.16, 0.47, 0, 0.5, 0.02, 0.49);
  shape.paint(PAINT.own, BLACK);
  for (const x of [-0.46, 0.47]) shape.box(x, 0.1, 0, 0.21, 0.2, 0.645);
  shape.paint(PAINT.headlight, [0.92, 0.93, 0.9]).box(0.735, 0.2, 0, 0.03, 0.04, 0.5);
  shape.paint(PAINT.tailLight, [0.6, 0.05, 0.04]).box(-0.735, 0.25, 0, 0.03, 0.04, 0.54);
  return shape.geometry(UNIT);
}

/** A long body with flat sides and round edges on top. */
const hull = (length: number, wide: number, bottom: number, top: number): At[][] =>
  ([[-length, 0.03], [-length + 0.03, 0], [length - 0.05, 0], [length, 0.035]] as const).map(([x, inset]) => {
    const [w, low, high, r] = [wide - inset, bottom + inset * 0.6, top - inset * 0.8, 0.06];
    return ([[w, low], [w, high - r], [w - r * 0.35, high - r * 0.3], [w - r, high], [r - w, high], [r * 0.35 - w, high - r * 0.3], [-w, high - r], [-w, low]] as const).map(([z, y]): At => [x, y, z]);
  });

function bus(): BufferGeometry {
  const shape = new Shape();
  // Version 1's bus is 10 m long, and this one 12 m.
  const [long, wide] = [1.98, 0.41];
  const axles = AXLES.bus.map((x) => x / UNIT);
  shape.paint(PAINT.body).loft(hull(long, wide, 0.1, 0.96));
  shape.paint(PAINT.own, BLACK).box(0, 0.085, 0, long * 1.9, 0.07, wide * 1.8);
  for (const side of SIDES) {
    shape.paint(PAINT.own, BLACK).box(-0.04, 0.64, side * wide, long * 1.86, 0.31, 0.012);
    shape.paint(PAINT.own, WHITE).box(0, 0.32, side * wide, long * 1.9, 0.035, 0.008);
    for (let k = 0; k < 10; k++) {
      const x = -1.7 + k * 0.375;
      // The doors are on the side of the pavement.
      if (side > 0 && (k === 4 || k === 9)) {
        shape.paint(PAINT.own, BLACK).box(x, 0.45, side * wide, 0.33, 0.69, 0.016);
        shape.paint(PAINT.cabin);
        for (const d of SIDES) shape.box(x + d * 0.079, 0.46, side * wide, 0.135, 0.6, 0.024);
      } else shape.paint(PAINT.cabin).box(x, 0.63, side * wide, 0.345, 0.26, 0.022);
    }
    shape.paint(PAINT.own, BLACK);
    for (const x of axles) shape.turn(x, 0.14, [[0.165, side * (wide - 0.1)], [0.165, side * (wide + 0.004)]], 14);
    shape.bar([long, 0.82, side * (wide - 0.02)], [long + 0.02, 0.82, side * (wide + 0.05)], 0.014).box(long + 0.02, 0.73, side * (wide + 0.055), 0.03, 0.16, 0.05);
    shape.paint(PAINT.headlight, [0.92, 0.93, 0.9]).box(long, 0.25, side * 0.28, 0.02, 0.06, 0.13);
    shape.paint(PAINT.tailLight, [0.6, 0.05, 0.04]).box(-long, 0.32, side * 0.33, 0.02, 0.14, 0.06);
  }
  shape.paint(PAINT.own, BLACK).box(long - 0.006, 0.57, 0, 0.03, 0.4, 0.7).box(long - 0.004, 0.85, 0, 0.02, 0.1, 0.6);
  shape.paint(PAINT.cabin).box(long + 0.002, 0.56, 0, 0.024, 0.36, 0.66).box(-long + 0.002, 0.7, 0, 0.02, 0.24, 0.6);
  shape.paint(PAINT.headlight, [0.95, 0.65, 0.2]).box(long + 0.004, 0.85, 0, 0.012, 0.06, 0.48).box(1.1, 0.86, wide, 0.4, 0.06, 0.016);
  shape.paint(PAINT.own, WHITE).box(-0.6, 0.985, 0, 0.9, 0.05, 0.42).box(0.7, 0.975, 0, 0.3, 0.03, 0.3);
  wheels(shape, axles, 0.36, BUS_WHEEL, JOINT.steeredRearWheel);
  return shape.geometry(UNIT);
}

/** A fire engine, 8 m long: the cabin in front, a white stripe, shutters, a ladder on the roof and blue lamps. */
function engine(): BufferGeometry {
  const shape = new Shape();
  const [long, wide] = [LENGTH.rescue / UNIT / 2, 0.36];
  const axles = AXLES.rescue.map((x) => x / UNIT);
  shape.paint(PAINT.body).loft(hull(long, wide, 0.12, 0.92));
  shape.paint(PAINT.own, BLACK).box(0, 0.09, 0, long * 1.9, 0.08, wide * 1.8);
  for (const side of SIDES) {
    shape.paint(PAINT.own, WHITE).box(0, 0.36, side * wide, long * 1.9, 0.07, 0.01);
    for (const x of [-0.98, -0.6, -0.22]) shape.paint(PAINT.own, PLATE).box(x, 0.6, side * wide, 0.33, 0.34, 0.012);
    for (const x of [0.42, 0.95]) shape.paint(PAINT.glass).box(x, 0.65, side * wide, 0.36, 0.26, 0.014);
    shape.paint(PAINT.own, PLATE).box(-0.35, 0.985, side * 0.13, 1.7, 0.035, 0.025);
    shape.paint(PAINT.headlight, [0.92, 0.93, 0.9]).box(long, 0.24, side * 0.25, 0.02, 0.07, 0.12);
    shape.paint(PAINT.tailLight, [0.6, 0.05, 0.04]).box(-long, 0.3, side * 0.28, 0.02, 0.13, 0.06);
    shape.paint(PAINT.headlight, [0.1, 0.35, 1]).box(long - 0.25, 0.96, side * 0.2, 0.14, 0.09, 0.14);
  }
  for (let k = 0; k < 8; k++) shape.paint(PAINT.own, PLATE).box(-1.1 + k * 0.215, 0.985, 0, 0.025, 0.025, 0.26);
  shape.paint(PAINT.glass).box(long + 0.002, 0.63, 0, 0.02, 0.32, 0.6);
  wheels(shape, axles, 0.31, BUS_WHEEL);
  return shape.geometry(UNIT);
}

/** One cloud of smoke. */
function puff(): BufferGeometry {
  const ring = (up: number, wide: number): At[] => Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * wide, up, Math.sin((i * Math.PI) / 4) * wide]);
  return new Shape().paint(PAINT.body).loft([ring(-1, 0.3), ring(-0.6, 0.8), ring(0, 1), ring(0.6, 0.8), ring(1, 0.3)]).geometry(1);
}

/** A stage in metres. It looks along its x. */
function stage(): BufferGeometry {
  const shape = new Shape();
  const { width, depth, floor } = STAGE;
  const [top, wide] = [floor + 3.6, width / 2];
  shape.paint(PAINT.own, [0.2, 0.17, 0.15]).box(0, floor / 2, 0, depth, floor, width);
  shape.paint(PAINT.body).box(-depth / 2 + 0.1, (floor + top) / 2, 0, 0.1, top - floor, width).box(0, top + 0.1, 0, depth + 0.4, 0.2, width + 0.4);
  shape.paint(PAINT.own, RIM);
  for (const side of SIDES) for (const x of [-1, 1]) shape.box(x * (depth / 2 - 0.1), (floor + top) / 2, side * (wide - 0.1), 0.14, top - floor, 0.14);
  shape.paint(PAINT.own, BLACK);
  for (const side of SIDES) shape.box(depth / 2 - 0.6, floor + 0.9, side * (wide - 0.8), 0.7, 1.8, 0.8);
  // The drums.
  shape.paint(PAINT.own, WHITE).box(-0.7, floor + 0.35, 0.3, 0.5, 0.6, 0.6).box(-0.7, floor + 0.45, -0.4, 0.4, 0.25, 0.4).box(-0.7, floor + 0.45, 1, 0.4, 0.25, 0.4);
  const lights: Colour[] = [[1, 0.75, 0.4], [1, 0.3, 0.35], [0.4, 0.55, 1], [0.4, 0.55, 1], [1, 0.3, 0.35], [1, 0.75, 0.4]];
  lights.forEach((light, i) => shape.paint(PAINT.headlight, light).box(depth / 2 + 0.1, top - 0.15, (i - 2.5) * 1.3, 0.25, 0.25, 0.35));
  return shape.geometry(1);
}

/** One wagon. Every one has lights at both ends, so a train looks the same in both directions. */
function wagon(): BufferGeometry {
  const shape = new Shape();
  const [long, wide] = [WAGON / UNIT / 2 - 0.05, 0.46];
  shape.paint(PAINT.body).loft(hull(long, wide, 0.12, 1.08));
  shape.paint(PAINT.own, BLACK);
  for (const x of [-1.55, 1.55]) shape.box(x, 0.08, 0, 0.8, 0.14, 0.62);
  shape.box(0, 0.6, 0, long * 2 + 0.1, 0.72, 0.5);
  for (const side of SIDES) {
    shape.paint(PAINT.own, BLACK).box(0, 0.72, side * wide, long * 1.92, 0.34, 0.012);
    shape.paint(PAINT.own, [0.75, 0.14, 0.12]).box(0, 0.28, side * wide, long * 1.94, 0.07, 0.01);
    for (let k = 0; k < 11; k++) {
      const x = (k - 5) * 0.42;
      if (k % 5 === 2 || k === 8) shape.paint(PAINT.cabin).box(x - 0.09, 0.56, side * wide, 0.16, 0.66, 0.024).box(x + 0.09, 0.56, side * wide, 0.16, 0.66, 0.024);
      else shape.paint(PAINT.cabin).box(x, 0.72, side * wide, 0.37, 0.28, 0.022);
    }
  }
  shape.paint(PAINT.own, [0.5, 0.51, 0.53]).box(-0.8, 1.1, 0, 1.2, 0.05, 0.5).box(1, 1.1, 0, 0.8, 0.05, 0.5);
  return shape.geometry(UNIT);
}

/** With trousers and short hair, or with a skirt and long hair. */
function person(skirt: boolean): BufferGeometry {
  const shape = new Shape();
  const hips = (THIGH + SHIN) / PERSON;
  const slim = skirt ? 0.9 : 1;
  type Ring = readonly [number, number, number, number?];
  const stack = (rings: readonly Ring[], by: number, x = 0, z = 0, parts = 8): void => void shape.stack(x, z, rings.map(([y, ...more]): Ring => [y + by, ...more]), parts);
  shape.paint(PAINT.shirt);
  stack([[-0.005, 0.038, 0.054], [0.04, 0.034, 0.048 * slim], [0.095, 0.041, 0.056 * slim, 0.002], [0.132, 0.039, 0.061 * slim], [0.155, 0.031, 0.052 * slim], [0.173, 0.017, 0.024]], hips, 0, 0, 12);
  shape.paint(PAINT.skin);
  stack([[0.165, 0.014, 0.015], [0.19, 0.013, 0.0135]], hips);
  const head = hips + 0.217;
  stack([[-0.044, 0.012, 0.012, 0.012], [-0.036, 0.026, 0.021, 0.006], [-0.018, 0.035, 0.03, 0.002], [0.004, 0.038, 0.034], [0.024, 0.035, 0.032], [0.04, 0.018, 0.018]], head, 0, 0, 12);
  shape.box(0.038, head - 0.003, 0, 0.012, 0.014, 0.008);
  shape.paint(PAINT.own, [0.08, 0.07, 0.07]);
  for (const side of SIDES) shape.box(0.034, head + 0.008, side * 0.013, 0.006, 0.007, 0.008);
  shape.paint(PAINT.hair);
  stack([[-0.016, 0.03, 0.036, -0.012], [0.006, 0.034, 0.0385, -0.01], [0.022, 0.041, 0.038, -0.003], [0.038, 0.034, 0.031, -0.004], [0.05, 0.014, 0.013, -0.005]], head, 0, 0, 12);
  if (skirt) {
    stack([[-0.075, 0.008, 0.026], [-0.05, 0.015, 0.035], [-0.015, 0.02, 0.039], [0.015, 0.02, 0.037]], head, -0.022);
    shape.paint(PAINT.shirt);
    stack([[-0.115, 0.062, 0.076], [-0.06, 0.052, 0.067], [0, 0.039, 0.056], [0.035, 0.034, 0.046]], hips, 0, 0, 12);
  } else {
    shape.paint(PAINT.trousers);
    stack([[-0.042, 0.022, 0.034], [-0.025, 0.035, 0.05], [0.006, 0.039, 0.0555]], hips, 0, 0, 12);
  }
  for (const [i, side] of SIDES.entries()) {
    const z = side * 0.027;
    shape.paint(skirt ? PAINT.skin : PAINT.trousers).joint(JOINT.leftThigh + i, 0, hips);
    stack([[-0.126, 0.013, 0.013], [-0.118, 0.02, 0.0185], [-0.05, 0.0245, 0.023], [0.008, 0.026, 0.024], [0.02, 0.015, 0.014]], hips, 0, z);
    const knee = hips - THIGH / PERSON;
    shape.joint(JOINT.leftShin + i, 0, knee);
    stack([[-0.112, 0.0165, 0.0165], [-0.04, 0.02, 0.018, -0.002], [-0.002, 0.0195, 0.018], [0.01, 0.011, 0.011]], knee, 0, z);
    shape.paint(PAINT.own, SHOE);
    stack([[-0.13, 0.036, 0.0165, 0.013], [-0.115, 0.034, 0.016, 0.012], [-0.098, 0.014, 0.012, -0.004]], knee, 0, z);
    const shoulder = hips + 0.138;
    const out = side * 0.066 * slim;
    shape.paint(PAINT.shirt).joint(JOINT.leftArm + i, 0, shoulder);
    // The lower arm is bent a little to the front.
    stack([[-0.084, 0.0135, 0.0125, 0.003], [-0.03, 0.0165, 0.0155], [-0.002, 0.0175, 0.0165], [0.014, 0.008, 0.008]], shoulder, 0, out);
    if (skirt) shape.paint(PAINT.skin);
    stack([[-0.145, 0.0105, 0.0105, 0.02], [-0.1, 0.0135, 0.0125, 0.007], [-0.08, 0.0125, 0.012, 0.003]], shoulder, 0, out);
    shape.paint(PAINT.skin);
    stack([[-0.17, 0.007, 0.005, 0.027], [-0.158, 0.012, 0.008, 0.024], [-0.144, 0.009, 0.008, 0.02]], shoulder, 0, out, 6);
    shape.joint(JOINT.none);
  }
  return shape.geometry(PERSON);
}

/** From far away: two legs that walk, a body and a head. */
function farPerson(): BufferGeometry {
  const shape = new Shape();
  const hips = (THIGH + SHIN) / PERSON;
  for (const [i, side] of SIDES.entries()) shape.joint(JOINT.leftThigh + i, 0, hips).paint(PAINT.trousers).box(0, hips / 2, side * 0.029, 0.045, hips, 0.045);
  shape.joint(JOINT.none).paint(PAINT.shirt).box(0, hips + 0.08, 0, 0.075, 0.175, 0.14);
  shape.paint(PAINT.skin).box(0.004, hips + 0.21, 0, 0.066, 0.07, 0.062);
  shape.paint(PAINT.hair).box(-0.006, hips + 0.248, 0, 0.074, 0.03, 0.07);
  return shape.geometry(PERSON);
}

/** An open umbrella as somebody holds it, around the same point as a person: it leans over the head. */
function umbrella(): BufferGeometry {
  const shape = new Shape();
  const [hand, top]: At[] = [[0.13, 0.3, 0.05], [0.05, 0.585, 0.01]];
  shape.paint(PAINT.own, [0.55, 0.56, 0.58]).bar(hand!, top!, 0.008);
  shape.paint(PAINT.shirt).stack(top![0], top![2], [[0.5, 0.185, 0.185], [0.535, 0.155, 0.155], [0.565, 0.1, 0.1], [0.58, 0.02, 0.02]]);
  return shape.geometry(PERSON);
}

/** The radius of the wheels of each car and of a bus, in metres. */
export const WHEELS = { cars: CARS.map(({ wheel }) => WHEEL * wheel * UNIT), bus: WHEEL * BUS_WHEEL * UNIT } as const;

/** Every shape once. The near ones are for the picture from close by. */
export const makeModels = () => ({ cars: CARS.map(car), farCar: farCar(), bus: bus(), wagon: wagon(), people: [person(false), person(true)], farPerson: farPerson(), umbrella: umbrella(), engine: engine(), puff: puff(), stage: stage() }) as const;
export type Models<T> = { readonly [K in keyof ReturnType<typeof makeModels>]: ReturnType<typeof makeModels>[K] extends readonly unknown[] ? readonly T[] : T };
