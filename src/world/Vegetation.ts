import type { Rng } from '../core/Random';
import type { Rect, Tree, TreeKind } from './City';

/** Circular keep-out area used while scattering trees and features. */
export interface Obstacle {
  x: number;
  z: number;
  r: number;
}

/** Keep-out rectangle (axis-aligned). */
export interface RectObstacle {
  rect: Rect;
  pad: number;
}

export function makeTree(rng: Rng, x: number, y: number, z: number, kind: TreeKind, scale: number): Tree {
  return { kind, x, y, z, scale, rot: rng.range(0, Math.PI * 2), tint: rng.int(0, 5) };
}

/**
 * Rejection-sample up to `count` trees inside `area`, keeping clear of circles,
 * rectangles and of each other (`spacing`).
 */
export function scatterTrees(
  rng: Rng,
  out: Tree[],
  area: Rect,
  y: number,
  count: number,
  spacing: number,
  circles: Obstacle[],
  rects: RectObstacle[],
  kinds: readonly (readonly [TreeKind, number])[],
  scale: readonly [number, number],
): number {
  const placed: Obstacle[] = [];
  let made = 0;
  for (let attempt = 0; attempt < count * 12 && made < count; attempt++) {
    const x = rng.range(area.x0, area.x1);
    const z = rng.range(area.z0, area.z1);
    if (circles.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < c.r * c.r)) continue;
    if (rects.some((o) => x > o.rect.x0 - o.pad && x < o.rect.x1 + o.pad && z > o.rect.z0 - o.pad && z < o.rect.z1 + o.pad)) continue;
    if (placed.some((c) => (c.x - x) ** 2 + (c.z - z) ** 2 < spacing * spacing)) continue;
    const kind = rng.weighted(kinds);
    const s = rng.range(scale[0], scale[1]) * (kind === 'bush' ? 0.8 : 1);
    out.push(makeTree(rng, x, y, z, kind, s));
    placed.push({ x, z, r: spacing });
    made++;
  }
  return made;
}

/** Distance from a point to a segment. */
export function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax;
  const ez = bz - az;
  const L = ex * ex + ez * ez;
  const t = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (pz - az) * ez) / L)) : 0;
  return Math.hypot(ax + ex * t - px, az + ez * t - pz);
}
