import type { Vector } from './camera.js';
import type { Point } from './geometry.js';
import type { House } from './types.js';

export type Door = Point & { readonly angle: number };

/** How far beside something a click can be, as a part of its distance. */
const HAND = 0.008;

/** Metres. */
export const FLOOR_HEIGHT = 3;
/** The height of the pavements and lots above the roads. */
export const KERB = 0.15;
/** So much higher than on the road is a car on a lot. */
export const ON_LOT = KERB + 0.05;

/** How far the walls go up from the ground. A place without a house is a thin plate. */
export const wallsOf = ({ floors }: House): number => (floors === 0 ? 0.05 : floors * FLOOR_HEIGHT);
/** In front of the door of each house, and the direction of its wall. */
export const doorsOf = (houses: readonly House[]): Door[] => houses.filter(({ floors }) => floors > 0).map(({ x, y, angle, depth }) => ({ x: x + Math.sin(angle) * (depth / 2 + 0.7), y: y - Math.cos(angle) * (depth / 2 + 0.7), angle }));
export const roofOf = ({ pitched, width, depth }: House): number => (pitched ? Math.min(width, depth) * 0.4 : 0);

/** The nearest thing that a ray passes at most as far away as it is large, and how many times the ray goes there. From far away, everything is a little larger, so that a hand can hit it. */
export function nearestTo<T extends Point>(things: Iterable<T>, sizeOf: (thing: T) => { readonly up: number; readonly radius: number }, eye: Vector, ray: Vector): { readonly thing: T; readonly far: number } | undefined {
  const length = Math.hypot(ray.x, ray.y, ray.up);
  let best: { readonly thing: T; readonly far: number; readonly off: number } | undefined;
  for (const thing of things) {
    const { up, radius } = sizeOf(thing);
    const [x, y, z] = [thing.x - eye.x, thing.y - eye.y, up - eye.up];
    const far = (x * ray.x + y * ray.y + z * ray.up) / length ** 2;
    if (far <= 0) continue;
    const off = Math.hypot(x - far * ray.x, y - far * ray.y, z - far * ray.up) / Math.max(radius, far * length * HAND);
    if (off < 1 && (best === undefined || off < best.off)) best = { thing, far, off };
  }
  return best;
}

/** The nearest house that a ray meets before it has gone `nearest` times. A pitched roof counts up to half of its height. */
export function houseAt(houses: readonly House[], eye: Vector, ray: Vector, nearest = Infinity): House | undefined {
  let found: House | undefined;
  for (const house of houses) {
    const [c, s] = [Math.cos(house.angle), Math.sin(house.angle)];
    const [x, y] = [eye.x - house.x, eye.y - house.y];
    /** Along the front, to the back, and up: from where the ray starts, how fast it goes, and what is in the house. */
    const axes = [
      [x * c + y * s, ray.x * c + ray.y * s, -house.width / 2, house.width / 2],
      [y * c - x * s, ray.y * c - ray.x * s, -house.depth / 2, house.depth / 2],
      [eye.up, ray.up, 0, KERB + wallsOf(house) + roofOf(house) / 2],
    ] as const;
    let [enter, leave] = [0, nearest];
    for (const [from, speed, low, high] of axes) {
      const [t, u] = [(low - from) / speed, (high - from) / speed];
      // Beside the house and parallel to it, both are infinite with the same sign.
      enter = Math.max(enter, Math.min(t, u));
      leave = Math.min(leave, Math.max(t, u));
    }
    if (enter < leave) [nearest, found] = [enter, house];
  }
  return found;
}
