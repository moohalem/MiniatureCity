/** The streets as lanes for cars and buses. Pure functions; everything is in metres. */
import type { Point } from './geometry.js';
import { LANES, ROAD_WIDTH } from './style.js';
import type { CityPlan } from './types.js';

/** A street in one direction, from the middle of one crossing to the middle of the next. */
export interface Road {
  readonly points: readonly Point[];
  /** How far each point is from the first one. */
  readonly far: readonly number[];
  readonly length: number;
  readonly lanes: number;
  /** From the middle of the street to the edge of the road. */
  readonly half: number;
  /** Behind the zebra crossing at its beginning. Whoever stands in this street has all of the car behind this point. */
  mouth: number;
  /** The same street in the other direction. */
  back?: Road;
}

/** From the middle of the zebra crossing to its end. */
const ZEBRA = 1.5;
/** Without a zebra crossing, a street begins this far from the middle of the crossing. */
const CORNER = 5;
const CELL = 40;

export interface OnRoad {
  readonly road: Road;
  readonly far: number;
}

export class Roads {
  readonly all: readonly Road[];
  /** The pieces of road in and around each square of the city. */
  readonly #cells = new Map<string, { readonly road: Road; readonly i: number }[]>();

  constructor({ streets, lines, crossings }: Pick<CityPlan, 'streets' | 'lines' | 'crossings'>) {
    // The bus of the district drives on a road of its own.
    const ways = streets.length > 0 ? streets : lines.filter(({ kind }) => kind === 'bus').map(({ path }) => ({ path, main: false }));
    this.all = ways.flatMap(({ path, main }) => [path, [...path].reverse()].map((points) => roadOf(points, main)));
    this.all.forEach((road, i) => (road.back = this.all[i % 2 === 0 ? i + 1 : i - 1]!));
    for (const road of this.all) {
      for (let i = 1; i < road.points.length; i++) {
        const [a, b] = [road.points[i - 1]!, road.points[i]!];
        for (let x = Math.floor((Math.min(a.x, b.x) - 1) / CELL); x <= Math.floor((Math.max(a.x, b.x) + 1) / CELL); x++) {
          for (let y = Math.floor((Math.min(a.y, b.y) - 1) / CELL); y <= Math.floor((Math.max(a.y, b.y) + 1) / CELL); y++) {
            const cell = this.#cells.get(`${x},${y}`);
            if (cell === undefined) this.#cells.set(`${x},${y}`, [{ road, i }]);
            else cell.push({ road, i });
          }
        }
      }
    }
    for (const { zebra: [a, b] } of crossings.flatMap((crossing) => crossing.streets)) {
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      for (const { road, far } of this.#near(middle, 0)) if (far < road.length / 2) road.mouth = Math.min(far + ZEBRA, road.length / 2);
    }
  }

  /** The pieces of road next to a point, with the metres between them and the point. */
  #near(p: Point, cells: number): { road: Road; far: number; beside: number; angle: number }[] {
    const [x, y] = [Math.floor(p.x / CELL), Math.floor(p.y / CELL)];
    const found: { road: Road; far: number; beside: number; angle: number }[] = [];
    for (let i = x - cells; i <= x + cells; i++) {
      for (let j = y - cells; j <= y + cells; j++) {
        for (const { road, i: k } of this.#cells.get(`${i},${j}`) ?? []) {
          const [a, b] = [road.points[k - 1]!, road.points[k]!];
          const length = road.far[k]! - road.far[k - 1]!;
          const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
          const along = Math.min(length, Math.max(0, (p.x - a.x) * dx + (p.y - a.y) * dy));
          found.push({ road, far: road.far[k - 1]! + along, beside: Math.hypot(p.x - a.x - dx * along, p.y - a.y - dy * along), angle: Math.atan2(dy, dx) });
        }
      }
    }
    return cells === 0 ? found.filter(({ beside }) => beside < 0.05) : found;
  }

  /** The road on which somebody comes from `before` straight to `at`, which are in the middle of a street. */
  find(before: Point, at: Point): OnRoad | undefined {
    const [dx, dy] = [at.x - before.x, at.y - before.y];
    const [length, angle] = [Math.hypot(dx, dy), Math.atan2(dy, dx)];
    // A little before the end, because other streets begin there.
    const back = Math.min(0.5, length / 2) / length;
    const found = this.#near({ x: at.x - dx * back, y: at.y - dy * back }, 0).find((piece) => Math.cos(piece.angle - angle) > 0.99);
    return found && { road: found.road, far: found.far + length * back };
  }

  /** The direction of the street next to a point, seen so that the point is on its right side, and how many metres the point is away from its kerb. On the road, that is less than 0. */
  streetAt(p: Point): { readonly angle: number; readonly kerb: number } {
    const all = this.#near(p, 1);
    const nearest = all.reduce<(typeof all)[number] | undefined>((best, piece) => (best === undefined || piece.beside < best.beside - 1e-6 ? piece : best), undefined);
    if (nearest === undefined) return { angle: 0, kerb: Infinity };
    const { road, far, angle } = nearest;
    const on = pointOn(road, far);
    return { angle: (p.x - on.x) * Math.sin(angle) - (p.y - on.y) * Math.cos(angle) >= 0 ? angle : angle + Math.PI, kerb: nearest.beside - road.half };
  }
}

/** How far along the road the nearest point to `p` is, and how far on its right side `p` is. */
export function seenFromRoad({ points, far: fars }: Road, p: Point): { readonly far: number; readonly aside: number } {
  let best = { far: 0, aside: Infinity };
  let nearest = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [a, b, length] = [points[i - 1]!, points[i]!, fars[i]! - fars[i - 1]!];
    const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    const along = Math.min(length, Math.max(0, (p.x - a.x) * dx + (p.y - a.y) * dy));
    const away = Math.hypot(p.x - a.x - dx * along, p.y - a.y - dy * along);
    if (away < nearest) [nearest, best] = [away, { far: fars[i - 1]! + along, aside: (p.x - a.x) * dy - (p.y - a.y) * dx }];
  }
  return best;
}

function roadOf(path: readonly Point[], main: boolean): Road {
  const points: Point[] = [];
  for (const p of path) {
    // A point on a straight line says nothing new.
    const [a, b] = [points.at(-2), points.at(-1)];
    if (a !== undefined && b !== undefined && Math.cos(Math.atan2(p.y - b.y, p.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x)) > 1 - 1e-12) points.pop();
    points.push(p);
  }
  const far = [0];
  for (let i = 1; i < points.length; i++) far.push(far[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  const [length, size] = [far.at(-1)!, main ? 'main' : 'other'] as const;
  return { points, far, length, lanes: LANES[size], half: ROAD_WIDTH[size] / 2, mouth: Math.min(CORNER, length / 2) };
}

/** The middle of the road, `far` metres from its beginning, or straight on beyond its ends. */
export function pointOn({ points, far: fars }: Road, far: number): Point {
  let i = 1;
  while (i < points.length - 1 && fars[i]! < far) i++;
  const [a, b] = [points[i - 1]!, points[i]!];
  const part = (far - fars[i - 1]!) / (fars[i]! - fars[i - 1]!);
  return { x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part };
}

/** Around a bend, the direction changes over twice this length. */
const BEND = 2;

/** The point `aside` metres on the right of the middle of the road, and the direction there. */
export function besideRoad(road: Road, far: number, aside: number): Point & { readonly angle: number } {
  const [on, a, b] = [pointOn(road, far), pointOn(road, far - BEND), pointOn(road, far + BEND)];
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  return { x: on.x + Math.sin(angle) * aside, y: on.y - Math.cos(angle) * aside, angle };
}
