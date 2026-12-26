/** The light of a time of day, as in Version 1, and the part of the city that has shadows (PHASE_6_PLAN.md §1.1). Pure functions. */
import type { CameraState, Vector } from './camera.js';
import type { Point } from './geometry.js';

export type Colour = readonly [number, number, number];

export interface Light {
  /** To the sun. */
  readonly sun: Vector;
  /** To the sun by day, and to the moon at night. */
  readonly from: Vector;
  /** Of the light that makes shadows, and of the sun in the sky. */
  readonly colour: Colour;
  readonly sunColour: Colour;
  readonly zenith: Colour;
  readonly horizon: Colour;
  /** The light in the shadows, from above and from the ground. */
  readonly above: Colour;
  readonly below: Colour;
  /** 0 by day, and 1 when all lamps are on. */
  readonly lamps: number;
  readonly stars: number;
  /** The share of the windows that shine. */
  readonly windows: number;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const mixed = (a: Colour, b: Colour, t: number): Colour => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const scaled = (a: Colour, k: number): Colour => [a[0] * k, a[1] * k, a[2] * k];
const smooth = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Hours, and the share of the windows that shine. Until step 5, it does not ask who is awake. */
const WINDOWS = [[0, 0.45], [2, 0.22], [5, 0.14], [7, 0.35], [17, 0.5], [19.5, 0.72], [22, 0.62], [24, 0.45]] as const;

export function lightAt(hour: number): Light {
  // The sun rises in the east at six, and is in the south at noon.
  const a = ((hour - 6) / 24) * 2 * Math.PI;
  const long = Math.hypot(Math.cos(a), Math.sin(a) * 0.92, 0.38);
  const sun: Vector = { x: Math.cos(a) / long, y: -0.38 / long, up: (Math.sin(a) * 0.92) / long };
  const day = smooth(-0.24, 0.22, sun.up);
  const dusk = (1 - smooth(0.02, 0.42, Math.abs(sun.up))) * smooth(-0.22, 0.02, sun.up);
  const tint = scaled(mixed([1, 0.5, 0.24], [1, 0.96, 0.9], smooth(0, 0.42, sun.up)), 1.15);
  const night = sun.up < 0;
  const next = WINDOWS.findIndex(([h]) => h >= hour);
  const [[h0, w0], [h1, w1]] = [WINDOWS[Math.max(0, next - 1)]!, WINDOWS[Math.max(1, next)]!];
  return {
    sun,
    from: night ? { x: -sun.x, y: sun.y, up: -sun.up } : sun,
    colour: night ? scaled([0.13, 0.17, 0.3], smooth(0, 0.12, -sun.up)) : scaled(tint, smooth(0, 0.15, sun.up)),
    // It is still in the sky when it is too low to shine on anything.
    sunColour: scaled(tint, smooth(-0.03, 0.1, sun.up)),
    zenith: mixed(mixed([0.015, 0.02, 0.06], [0.24, 0.46, 0.82], day), [0.3, 0.3, 0.5], dusk * 0.35),
    horizon: mixed(mixed([0.05, 0.06, 0.13], [0.72, 0.82, 0.92], day), [1, 0.56, 0.34], dusk * 0.8),
    above: mixed([0.05, 0.06, 0.12], [0.4, 0.47, 0.6], day),
    below: mixed([0.025, 0.025, 0.04], [0.28, 0.25, 0.2], day),
    lamps: 1 - smooth(-0.06, 0.2, sun.up),
    stars: 1 - day,
    windows: mix(w0, w1, (hour - h0) / (h1 - h0)),
  };
}

/** A square that a light looks at, seen from the light. */
export interface LightBox {
  readonly middle: Vector;
  /** From the middle to the sides, in metres. */
  readonly half: number;
}

/** Two directions across a direction. The first one is level. */
function across({ x, y, up }: Vector): readonly [Vector, Vector] {
  const flat = Math.hypot(x, y);
  const right = flat < 1e-6 ? { x: 1, y: 0, up: 0 } : { x: -y / flat, y: x / flat, up: 0 };
  return [right, { x: -right.y * up, y: right.x * up, up: right.y * x - right.x * y }];
}

/** Every size is this much larger than the one before. */
const [STEP, SMALLEST] = [1.25, 90];
/** The box moves in steps of its size divided by this. */
const MOVES = 32;

/**
 * What needs shadows or lamp light, for a camera, in a picture with `pixels` in each direction. The box follows the camera in whole
 * pixels and in few sizes, so that the edges of shadows stay where they are when the camera moves.
 */
export function boxFor({ x, y, distance, yaw, pitch }: CameraState, from: Vector, pixels: number, largest: number): LightBox {
  const wanted = Math.min(largest, distance * 1.25 + 24);
  const half = SMALLEST * STEP ** Math.max(0, Math.ceil(Math.log(wanted / SMALLEST) / Math.log(STEP)));
  // The camera sees more behind the point that it looks at than in front of it.
  const ahead = half * 0.3 * Math.cos(pitch);
  const at: Point = { x: x - Math.sin(yaw) * ahead, y: y + Math.cos(yaw) * ahead };
  const pixel = (2 * half) / pixels;
  const step = pixel * Math.max(1, Math.round((2 * half) / MOVES / pixel));
  const [right, top] = across(from);
  const middle = [right, top, from].reduce(
    (sum, v) => {
      const far = Math.round((at.x * v.x + at.y * v.y) / step) * step;
      return { x: sum.x + v.x * far, y: sum.y + v.y * far, up: sum.up + v.up * far };
    },
    { x: 0, y: 0, up: 0 },
  );
  return { half, middle };
}
