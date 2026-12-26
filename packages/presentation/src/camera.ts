/** Where the camera is, and how it moves (PHASE_6_PLAN.md §9, criterion 13). Pure functions; `y` goes to the north, and heights go up from the ground. */
import type { Point } from './geometry.js';
import type { Layout } from './layout.js';

/** The camera looks at a point on the ground. */
export interface CameraState extends Point {
  /** From that point to the camera, in metres. */
  readonly distance: number;
  /** 0 looks to the north, and more turns the camera to the left around the city. */
  readonly yaw: number;
  /** 0 is flat on the ground, and a quarter of a circle is from straight above. */
  readonly pitch: number;
}

/** A place or a direction in the city. */
export interface Vector extends Point {
  readonly up: number;
}

/** What the camera sees from its lower to its upper edge. */
export const VIEW_ANGLE = (43 * Math.PI) / 180;
const [NEAREST, LOWEST, HIGHEST] = [20, 0.12, 1.5];

type Bounds = Pick<Layout, 'west' | 'east' | 'south' | 'north'>;

/** From where the whole city is in the picture. `aspect` is the width of the picture divided by its height. */
export function wholeCity({ west, east, south, north }: Bounds, aspect: number): CameraState {
  const [width, height] = [east - west, north - south];
  const across = Math.tan(VIEW_ANGLE / 2);
  // It is seen at an angle, so the near side of the city is larger. A little room is left at the sides.
  const distance = Math.max((width * 1.1) / (2 * across * aspect), (height * 0.8) / (2 * across)) + height * 0.2;
  return { x: (west + east) / 2, y: (south + north) / 2 - height * 0.05, distance: Math.max(NEAREST, distance), yaw: 0, pitch: 0.95 };
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** Never below the ground, never away from the city, and never so far that the city gets lost. */
export function keepInside(state: CameraState, bounds: Bounds, aspect: number): CameraState {
  return {
    x: clamp(state.x, bounds.west, bounds.east),
    y: clamp(state.y, bounds.south, bounds.north),
    distance: clamp(state.distance, NEAREST, wholeCity(bounds, aspect).distance * 1.3),
    yaw: state.yaw,
    pitch: clamp(state.pitch, LOWEST, HIGHEST),
  };
}

export function eyeOf({ x, y, distance, yaw, pitch }: CameraState): Vector {
  const flat = distance * Math.cos(pitch);
  return { x: x + flat * Math.sin(yaw), y: y - flat * Math.cos(yaw), up: distance * Math.sin(pitch) };
}

/** The direction from the camera to a point of the picture. `right` and `above` go from -1 to 1. */
export function rayThrough({ yaw, pitch }: CameraState, aspect: number, right: number, above: number): Vector {
  const [r, a] = [right * Math.tan(VIEW_ANGLE / 2) * aspect, above * Math.tan(VIEW_ANGLE / 2)];
  const forward = Math.cos(pitch) + a * Math.sin(pitch);
  return { x: r * Math.cos(yaw) - forward * Math.sin(yaw), y: r * Math.sin(yaw) + forward * Math.cos(yaw), up: a * Math.cos(pitch) - Math.sin(pitch) };
}

/** Where a ray meets the ground, if it does. */
export function groundAt(eye: Vector, ray: Vector): Point | undefined {
  if (ray.up > -1e-3) return undefined;
  const t = -eye.up / ray.up;
  return { x: eye.x + ray.x * t, y: eye.y + ray.y * t };
}

/** The ground goes along with a finger that moves to the right and down by a part of the height of the picture. */
export function drag(state: CameraState, right: number, down: number): CameraState {
  const metres = 2 * Math.tan(VIEW_ANGLE / 2) * state.distance;
  const [r, f] = [-right * metres, (down * metres) / Math.max(0.35, Math.sin(state.pitch))];
  return { ...state, x: state.x + r * Math.cos(state.yaw) - f * Math.sin(state.yaw), y: state.y + r * Math.sin(state.yaw) + f * Math.cos(state.yaw) };
}

/** `times` below 1 goes nearer. What is at `towards` stays about where it is in the picture. */
export function zoom(state: CameraState, times: number, towards: Point = state): CameraState {
  const distance = Math.max(NEAREST, state.distance * times);
  const part = 1 - distance / state.distance;
  return { ...state, distance, x: state.x + (towards.x - state.x) * part, y: state.y + (towards.y - state.y) * part };
}

export const turn = (state: CameraState, yaw: number, pitch = 0): CameraState => ({ ...state, yaw: state.yaw + yaw, pitch: state.pitch + pitch });

/** A part of the way from one state to another. Close to the end, it is the other one. */
export function between(from: CameraState, to: CameraState, part: number): CameraState {
  const at = (a: number, b: number): number => a + (b - a) * part;
  const next = { x: at(from.x, to.x), y: at(from.y, to.y), distance: at(from.distance, to.distance), yaw: at(from.yaw, to.yaw), pitch: at(from.pitch, to.pitch) };
  const left = Math.hypot(next.x - to.x, next.y - to.y, next.distance - to.distance) / to.distance + Math.abs(next.yaw - to.yaw) + Math.abs(next.pitch - to.pitch);
  return left < 1e-3 ? to : next;
}
