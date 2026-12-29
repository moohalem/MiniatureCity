/** Where the stage of a concert stands in a park, and where its audience stands (PHASE_7_PLAN.md §5.4). Pure. */
import { besides, chance, contains, type Point } from './geometry.js';
import type { Layout, Park, Place } from './types.js';

/** The stage in metres: from side to side, and from its back to the front. Its floor is so high. */
export const STAGE = { width: 8, depth: 5, floor: 1 } as const;
/** Between two people of the audience, and from the stage to the first ones. */
const [APART, BEFORE] = [0.85, 1.8];
/** They keep so far away from trees and from the edge of the park. */
const FREE = 0.7;

/** The stage looks to the street. */
export const stageIn = ({ stage: { x, y, angle } }: Park): Place => ({ x, y, angle: angle - Math.PI / 2 });

/** The free places in front of the stage and beside it, the nearest ones first. All look to it. */
export function audienceIn(park: Park, trees: Layout['trees']): Place[] {
  const { x, y, angle } = stageIn(park);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const reach = Math.max(...park.outline.map((p) => Math.hypot(p.x - x, p.y - y)));
  const near = trees.filter((tree) => contains(park.outline, tree));
  const isInside = (p: Point): boolean => [[FREE, 0], [-FREE, 0], [0, FREE], [0, -FREE]].every(([dx, dy]) => contains(park.outline, { x: p.x + dx!, y: p.y + dy! }));
  const found: (Place & { readonly far: number })[] = [];
  const front = STAGE.depth / 2 + BEFORE;
  for (let row = 0; front + row * APART < reach; row++) {
    for (let column = -Math.ceil(reach / APART); column * APART < reach; column++) {
      // Nobody stands exactly in a line with the others.
      const id = row * 1000 + column;
      const [ahead, aside] = [front + (row + (chance(id) - 0.5) * 0.3) * APART, (column + (row % 2) / 2 + (chance(id + 0.5) - 0.5) * 0.3) * APART];
      const p = { x: x + c * ahead - s * aside, y: y + s * ahead + c * aside };
      if (!isInside(p) || near.some((tree) => Math.hypot(tree.x - p.x, tree.y - p.y) < FREE) || park.taken.some((r) => besides(r, p) < 0.4)) continue;
      found.push({ ...p, angle: Math.atan2(y - p.y, x - p.x), far: Math.hypot(ahead, aside) });
    }
  }
  return found.sort((a, b) => a.far - b.far);
}

/** So far ahead of the middle of the stage and beside it. */
const at = (park: Park, places: readonly (readonly [ahead: number, aside: number])[]): Place[] => {
  const { x, y, angle } = stageIn(park);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return places.map(([ahead, aside]) => ({ x: x + c * ahead - s * aside, y: y + s * ahead + c * aside, angle }));
};

/** Four people who play, one of them in front. */
export const bandOn = (park: Park): Place[] => at(park, [[1.3, 0], [-0.4, -2], [-0.4, 2], [-1.2, 0.3]]);

/** What the lamps of the stage light: the band, and the two sides of the audience. */
export const lightsOf = (park: Park): Place[] => at(park, [[2, 0], [8.5, -6], [8.5, 6]]);
