/** Plane geometry in metres, with `y` to the north, as in the world. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** The points where `keep` is 0 or more; it must be linear. The polygon must be convex. */
function cut(polygon: readonly Point[], keep: (p: Point) => number): Point[] {
  return polygon.flatMap((p, i) => {
    const q = polygon[(i + 1) % polygon.length]!;
    const [a, b] = [keep(p), keep(q)];
    const t = a / (a - b);
    const crossing = a < 0 !== b < 0 ? [{ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }] : [];
    return a < 0 ? crossing : [p, ...crossing];
  });
}

export function middleOf(points: readonly Point[]): Point {
  const sum = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / points.length, y: sum.y / points.length };
}

/** Is `p` inside the polygon? A line from it to the right then crosses an odd number of sides. */
export function contains(polygon: readonly Point[], p: Point): boolean {
  let inside = false;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x)) inside = !inside;
  });
  return inside;
}

/** A straight piece of a road: everything up to `reach` from the line between `a` and `b`. */
export interface Strip {
  readonly a: Point;
  readonly b: Point;
  readonly reach: number;
}

export function distanceTo({ a, b }: Pick<Strip, 'a' | 'b'>, p: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

/** Does a strip reach into a convex polygon? */
export function reaches(strip: Strip, polygon: readonly Point[]): boolean {
  if (polygon.length === 0) return false;
  const { a, b, reach } = strip;
  const near = (p: Point, side: Pick<Strip, 'a' | 'b'>): boolean => distanceTo(side, p) < reach - 1e-6;
  if (contains(polygon, a) || contains(polygon, b)) return true;
  if (polygon.some((p, i) => near(p, strip) || near(a, { a: p, b: polygon[(i + 1) % polygon.length]! }) || near(b, { a: p, b: polygon[(i + 1) % polygon.length]! }))) return true;
  // The strip may also go straight through, far away from all corners.
  const side = (p: Point, q: Point, r: Point): boolean => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) > 0;
  return polygon.some((p, i) => {
    const q = polygon[(i + 1) % polygon.length]!;
    return side(a, b, p) !== side(a, b, q) && side(p, q, a) !== side(p, q, b);
  });
}

/** What is left of a convex polygon beside a strip: the part on the side of `centre`. */
export function cutAway(polygon: readonly Point[], { a, b, reach }: Strip, centre: Point): Point[] {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  const across = (p: Point): number => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
  const side = Math.sign(across(centre));
  return cut(polygon, (p) => side * across(p) - reach);
}

/** A rectangle on the ground. `angle` is the direction of its front; what is behind the front is on the left of it. */
export interface Rectangle extends Point {
  readonly angle: number;
  /** Along the front. */
  readonly width: number;
  readonly depth: number;
}

/** Front left, front right, back right, back left, seen from behind the front. */
export function cornersOf({ x, y, angle, width, depth }: Rectangle): Point[] {
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([s, t]) => {
    const [u, v] = [(s! * width) / 2, (t! * depth) / 2];
    return { x: x + u * ux - v * uy, y: y + u * uy + v * ux };
  });
}

/** A side below this makes a rectangle much worse: 16 × 5 m is no house, and 9 × 8 m is one. */
const NARROW = 9;

/** The best rectangle in a convex polygon with its front in the direction `angle`: large, not too narrow, up to the wanted size, and as near to the front as it can. */
export function bestRectangle(polygon: readonly Point[], angle: number, want: { readonly width: number; readonly depth: number }): Rectangle | undefined {
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const turned = polygon.map(({ x, y }) => ({ u: x * ux + y * uy, v: y * ux - x * uy }));
  const vs = turned.map((p) => p.v);
  const [front, back] = [Math.min(...vs), Math.max(...vs)];
  /** From where to where the polygon goes, `v` behind the front. */
  const span = (v: number): readonly [number, number] => {
    const us = turned.flatMap((p, i) => {
      const q = turned[(i + 1) % turned.length]!;
      if (Math.min(p.v, q.v) > v || Math.max(p.v, q.v) < v) return [];
      return p.v === q.v ? [p.u, q.u] : [p.u + ((q.u - p.u) * (v - p.v)) / (q.v - p.v)];
    });
    return [Math.min(...us), Math.max(...us)];
  };
  // Every half metre. The polygon is convex, so whatever fits at the front and at the back also fits in between.
  const rows = Array.from({ length: Math.floor((back - front) * 2) + 1 }, (_, i) => ({ v: front + i / 2, span: span(front + i / 2) }));
  let best: { readonly score: number; readonly left: number; readonly right: number; readonly v: number; readonly depth: number } | undefined;
  for (const [i, near] of rows.entries()) {
    for (const far of rows.slice(i + 1)) {
      const depth = far.v - near.v;
      if (depth > want.depth) break;
      const [left, right] = [Math.max(near.span[0], far.span[0]), Math.min(near.span[1], far.span[1])];
      const width = Math.min(right - left, want.width);
      if (width <= 0) break;
      const score = width * depth * Math.min(1, width / NARROW, depth / NARROW) ** 4;
      if (score > (best?.score ?? 0) + 1e-6) best = { score, left, right, v: near.v, depth };
    }
  }
  if (best === undefined) return undefined;
  const [u, v] = [(best.left + best.right) / 2, best.v + best.depth / 2];
  return { x: u * ux - v * uy, y: u * uy + v * ux, angle, width: Math.min(best.right - best.left, want.width), depth: best.depth };
}

/** `Math.min(...values)` fails with too many values. */
export const least = (values: readonly number[]): number => values.reduce((a, b) => Math.min(a, b), Infinity);

/** Below 0 if the points go clockwise. */
export function areaOf(points: readonly Point[]): number {
  return points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]!;
    return sum + (p.x * q.y - q.x * p.y) / 2;
  }, 0);
}

/** Finds what is near a point, among things that never move. */
export function nearby<T>(items: readonly T[], pointsOf: (item: T) => readonly Point[], margin: number): (p: Point) => readonly T[] {
  const SIZE = 50;
  const cells = new Map<string, T[]>();
  for (const item of items) {
    const points = pointsOf(item);
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    for (let i = Math.floor((Math.min(...xs) - margin) / SIZE); i <= Math.floor((Math.max(...xs) + margin) / SIZE); i++) {
      for (let j = Math.floor((Math.min(...ys) - margin) / SIZE); j <= Math.floor((Math.max(...ys) + margin) / SIZE); j++) {
        const cell = cells.get(`${i},${j}`);
        if (cell === undefined) cells.set(`${i},${j}`, [item]);
        else cell.push(item);
      }
    }
  }
  return ({ x, y }) => cells.get(`${Math.floor(x / SIZE)},${Math.floor(y / SIZE)}`) ?? [];
}

/** How far a point is from a rectangle. 0 inside of it. */
export function besides({ x, y, angle, width, depth }: Rectangle, p: Point): number {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [u, v] = [(p.x - x) * c + (p.y - y) * s, (p.y - y) * c - (p.x - x) * s];
  return Math.hypot(Math.max(0, Math.abs(u) - width / 2), Math.max(0, Math.abs(v) - depth / 2));
}

/** The point `far` metres along a line, and the direction of the line there. */
export function along(path: readonly Point[], far: number): Point & { readonly angle: number } {
  let left = far;
  for (let i = 1; ; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= length || i === path.length - 1) return { x: a.x + ((b.x - a.x) * left) / length, y: a.y + ((b.y - a.y) * left) / length, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    left -= length;
  }
}

export const lengthOf = (path: readonly Point[]): number => path.slice(1).reduce((sum, b, i) => sum + Math.hypot(b.x - path[i]!.x, b.y - path[i]!.y), 0);

/** A number from 0 to 1 that always belongs to `n`. */
export function chance(n: number): number {
  let h = Math.imul(n + 1, 374_761_393);
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177);
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
}
