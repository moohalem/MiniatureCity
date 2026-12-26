import type { Vector } from './camera.js';
import type { House } from './layout.js';

/** Metres. */
export const FLOOR_HEIGHT = 3;
/** The height of the pavements and lots above the roads. */
export const KERB = 0.15;

/** How far the walls go up from the ground. A place without a house is a thin plate. */
export const wallsOf = ({ floors }: House): number => (floors === 0 ? 0.05 : floors * FLOOR_HEIGHT);
export const roofOf = ({ pitched, width, depth }: House): number => (pitched ? Math.min(width, depth) * 0.4 : 0);

/** The nearest house that a ray meets. A pitched roof counts up to half of its height. */
export function houseAt(houses: readonly House[], eye: Vector, ray: Vector): House | undefined {
  let [nearest, found]: [number, House | undefined] = [Infinity, undefined];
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
