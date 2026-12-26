/**
 * Where everything stands in the 3D city, from the answer to `city.map` (PHASE_6_PLAN.md §2). Pure functions, without
 * Three.js: the same city always gives the same layout. Everything is in metres, with `y` to the north.
 */
import { contains, cornersOf, cutAway, distanceTo, bestRectangle, middleOf, reaches, type Point, type Rectangle, type Strip } from './geometry.js';
import { styleOf, type Style } from './style.js';

/** What the view needs to know about a city. The answer to `city.map` has all of it. */
export interface CityPlan {
  readonly footways: readonly (readonly [Point, Point])[];
  readonly facilities: readonly { readonly type: string; readonly footprint: readonly Point[] }[];
  readonly lines: readonly { readonly kind: string; readonly path: readonly Point[] }[];
  /** The side between the first two points of a lot is its front. */
  readonly lots: readonly (readonly Point[])[];
  /** From crossing to crossing. */
  readonly streets: readonly { readonly path: readonly Point[]; readonly main: boolean }[];
}

/** Metres. They move to the `cities` pack when the simulation needs them too (§4.1). */
export const ROAD_WIDTH = { main: 13, other: 7 } as const;
export const PAVEMENT_WIDTH = 3;
export const PATH_WIDTH = 3;
/** Between a house and the next lot. */
const GAP = 0.1;

export interface House extends Rectangle {
  /** Index in the facilities of the map. */
  readonly facility: number;
  readonly type: string;
  /** 0 for a place without a house, such as a park. */
  readonly floors: number;
  readonly pitched: boolean;
}

/** One side of all streets around a block, or around the whole city. */
export interface Block {
  /** Where the road ends and the pavement begins, counterclockwise around a block and clockwise around the city. */
  readonly kerb: readonly Point[];
  /** Where the pavement ends. It has as many points as `kerb`, and they belong together. */
  readonly ground: readonly Point[];
}

export interface Layout {
  readonly west: number;
  readonly east: number;
  readonly south: number;
  readonly north: number;
  readonly blocks: readonly Block[];
  /** What is outside of all streets. Missing in a place without any. */
  readonly outside?: Block;
  /** Straight pieces of paths that are not along a street. */
  readonly paths: readonly (readonly [Point, Point])[];
  readonly houses: readonly House[];
}

/** A number from 0 to 1 that always belongs to `n`. */
export function chance(n: number): number {
  let h = Math.imul(n + 1, 374_761_393);
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177);
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
}

/** `character` is the id of the city's character, or '' for the authored district. */
export function layoutCity(plan: CityPlan, character: string): Layout {
  // The district has no streets for cars. Its bus drives on a road of its own.
  const streets = plan.streets.length > 0 ? plan.streets : plan.lines.filter(({ kind }) => kind === 'bus').map(({ path }) => ({ path, main: false }));
  const roads = streets.flatMap(({ path, main }): Strip[] => path.slice(1).map((b, i) => ({ a: path[i]!, b, reach: ROAD_WIDTH[main ? 'main' : 'other'] / 2 })));
  const points = [...plan.footways.flat(), ...plan.lots.flat(), ...plan.facilities.flatMap((f) => f.footprint)];
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const bounds = { west: least(xs), east: -least(xs.map((x) => -x)), south: least(ys), north: -least(ys.map((y) => -y)) };
  const faces = facesOf(roads);
  const outside = faces.find((face) => areaOf(face.map(({ a }) => a)) < 0);
  return {
    ...bounds,
    blocks: faces.filter((face) => face !== outside).map(blockIn),
    ...(outside === undefined ? {} : { outside: blockIn(outside) }),
    paths: plan.streets.length > 0 ? [] : plan.footways.flatMap((path) => besideRoads(path, roads)),
    houses: housesOf(plan, roads, styleOf(character), bounds),
  };
}

/** `Math.min(...values)` fails with too many values. */
const least = (values: readonly number[]): number => values.reduce((a, b) => Math.min(a, b), Infinity);

function areaOf(points: readonly Point[]): number {
  return points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]!;
    return sum + (p.x * q.y - q.x * p.y) / 2;
  }, 0);
}

/** The areas between the roads, each as the pieces of road around it. The area is on the left of each piece. */
function facesOf(roads: readonly Strip[]): Strip[][] {
  const key = ({ x, y }: Point): string => `${x},${y}`;
  const from = new Map<string, Strip[]>();
  for (const { a, b, reach } of roads) {
    for (const way of [{ a, b, reach }, { a: b, b: a, reach }]) {
      const others = from.get(key(way.a));
      if (others === undefined) from.set(key(way.a), [way]);
      else others.push(way);
    }
  }
  const direction = ({ a, b }: Strip): number => Math.atan2(b.y - a.y, b.x - a.x);
  for (const ways of from.values()) ways.sort((a, b) => direction(a) - direction(b));
  /** At the end of a piece, the first one on its left. */
  const next = (way: Strip): Strip => {
    const ways = from.get(key(way.b))!;
    const back = ways.findIndex((w) => key(w.b) === key(way.a));
    return ways[(back + ways.length - 1) % ways.length]!;
  };
  const seen = new Set<Strip>();
  const faces: Strip[][] = [];
  for (const start of [...from.values()].flat()) {
    if (seen.has(start)) continue;
    const face: Strip[] = [];
    for (let way = start; !seen.has(way); way = next(way)) {
      seen.add(way);
      face.push(way);
    }
    faces.push(face);
  }
  return faces;
}

/** How far a kerb goes around a corner, and in how many steps. */
const [CORNER, STEPS] = [4, 4];

function blockIn(face: readonly Strip[]): Block {
  const kerb: Point[] = [];
  const ground: Point[] = [];
  const corners = (more: number): Point[] => face.map((after, i) => corner(face[(i + face.length - 1) % face.length]!, after, more));
  const [tips, inners] = [corners(0), corners(PAVEMENT_WIDTH)];
  face.forEach((after, i) => {
    const before = face[(i + face.length - 1) % face.length]!;
    const [tip, inner] = [tips[i]!, inners[i]!];
    const [d, e] = [directionOf(before), directionOf(after)];
    if (d.x * e.y - d.y * e.x < 0.3) {
      kerb.push(tip);
      ground.push(inner);
      return;
    }
    // Beside a short piece of road, only up to the middle between two tips.
    const [back, ahead] = [-1, 1].map((way) => {
      const other = tips[(i + way + face.length) % face.length]!;
      return Math.min(CORNER, Math.hypot(other.x - tip.x, other.y - tip.y) / 2);
    }) as [number, number];
    for (let step = 0; step <= STEPS; step++) {
      // A curve from one side to the other, with the tip as its control point.
      const t = step / STEPS;
      const [p, q] = [-back * (1 - t) ** 2, ahead * t ** 2];
      kerb.push({ x: tip.x + d.x * p + e.x * q, y: tip.y + d.y * p + e.y * q });
      ground.push(inner);
    }
  });
  return { kerb, ground };
}

function directionOf({ a, b }: Strip): Point {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
}

/** Where the left edges of two pieces of road meet, `more` metres further out. */
function corner(before: Strip, after: Strip, more: number): Point {
  const [d, e, at] = [directionOf(before), directionOf(after), after.a];
  const [r, s] = [before.reach + more, after.reach + more];
  const turn = d.x * e.y - d.y * e.x;
  // Nearly straight on: halfway between the two edges.
  if (Math.abs(turn) < 0.12) return { x: at.x - (d.y * r + e.y * s) / 2, y: at.y + (d.x * r + e.x * s) / 2 };
  const along = (r * (d.x * e.x + d.y * e.y) - s) / turn;
  return { x: at.x - d.y * r + d.x * along, y: at.y + d.x * r + d.y * along };
}

/** The part of a path that is on no road. Paths meet roads only at their ends. */
function besideRoads([from, to]: readonly [Point, Point], roads: readonly Strip[]): (readonly [Point, Point])[] {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) * 2);
  const at = (i: number): Point => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
  const isFree = (i: number): boolean => roads.every((road) => distanceTo(road, at(i)) >= road.reach);
  let [first, last] = [0, steps];
  while (first < last && !isFree(first)) first++;
  while (last > first && !isFree(last)) last--;
  return first < last ? [[at(first), at(last)]] : [];
}

/** Finds what is near a point, among things that never move. */
function nearby<T>(items: readonly T[], pointsOf: (item: T) => readonly Point[], margin: number): (p: Point) => readonly T[] {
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

function housesOf({ facilities, lots }: CityPlan, roads: readonly Strip[], style: Style, { west, east, south, north }: Pick<Layout, 'west' | 'east' | 'south' | 'north'>): House[] {
  const lotsNear = nearby(lots, (lot) => lot, 0);
  // Every road that can reach into a lot is near the middle of the lot.
  const roadsNear = nearby(roads, ({ a, b }) => [a, b], 60);
  const middle = { x: (west + east) / 2, y: (south + north) / 2 };
  const radius = Math.max(east - west, north - south) / 2;

  return facilities.map(({ type, footprint }, facility) => {
    const [centre, look] = [middleOf(footprint), style.houses[type] ?? style.other];
    const lot = lotsNear(centre).find((outline) => contains(outline, centre));
    const place = lot === undefined ? onFootprint(footprint, roads) : inLot(lot, roadsNear(middleOf(lot)), look);
    /** 1 in the middle of the city, and 0 at its edge. */
    const central = Math.max(0, 1 - Math.hypot(centre.x - middle.x, centre.y - middle.y) / radius);
    const [low, high] = look.floors;
    const floors = Math.round(low + (high - low) * chance(facility) + (look.towers ?? 0) * central ** 2);
    return { ...place, facility, type, floors, pitched: look.pitched ?? false };
  });
}

const narrow = ({ width, depth }: Rectangle): number => Math.min(width, depth);

/** No house is narrower than this, in metres. */
export const SMALLEST_HOUSE = 6;

/** The best place for a house in a lot, clear of roads and pavements. In about one of 4,000 lots of an old town there is no room for one, and it takes a part of the pavement. */
function inLot(lot: readonly Point[], roads: readonly Strip[], look: Style['other']): Rectangle {
  let house: Rectangle | undefined;
  for (const pavement of [PAVEMENT_WIDTH, 2, 1, 0]) {
    house = besidePavement(lot, roads.map((road) => ({ ...road, reach: road.reach + pavement })), look);
    if (house !== undefined && narrow(house) >= SMALLEST_HOUSE) return house;
  }
  if (house === undefined) throw new Error(`no room for a house in the lot at ${lot[0]!.x}, ${lot[0]!.y}`);
  return house;
}

function besidePavement(lot: readonly Point[], roads: readonly Strip[], { size: [width, depth], garden = 0 }: Style['other']): Rectangle | undefined {
  const centre = middleOf(lot);
  const [a, b] = lot as readonly [Point, Point];
  let free = lot.reduce<readonly Point[]>((left, p, i) => cutAway(left, { a: p, b: lot[(i + 1) % lot.length]!, reach: GAP }, centre), lot);
  // The cut that costs least comes first. After it, roads that only touch the same corner are often far enough away.
  for (let left = roads; ; ) {
    left = left.filter((road) => reaches(road, free));
    if (left.length === 0) break;
    free = left.map((road) => cutAway(free, road, centre)).reduce((best, other) => (areaOf(other) > areaOf(best) ? other : best));
  }
  const front = Math.atan2(b.y - a.y, b.x - a.x);
  let house = bestRectangle(free, front, { width, depth });
  if (house !== undefined && narrow(house) < SMALLEST_HOUSE + 2) {
    // A lean lot. A house that is turned a little may have more room than one along the street.
    const turned = [-7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7].flatMap((step) => bestRectangle(free, front + (step * Math.PI) / 36, { width, depth }) ?? []);
    house = [house, ...turned].reduce((best, other) => (narrow(other) > narrow(best) ? other : best));
  }
  if (house === undefined || garden === 0) return house;
  // Further back, if there is as much room.
  const { angle } = house;
  const back = { ...house, x: house.x - Math.sin(angle) * garden, y: house.y + Math.cos(angle) * garden };
  return cornersOf(back).every((p) => contains(free, p)) ? back : house;
}

/** In the district, the outline of a building is a rectangle that is clear of all roads. Its front is the side next to a road. */
function onFootprint(footprint: readonly Point[], roads: readonly Strip[]): Rectangle {
  const sides = footprint.map((a, i) => ({ a, b: footprint[(i + 1) % footprint.length]! }));
  const distance = (side: { readonly a: Point; readonly b: Point }): number => least(roads.map((road) => distanceTo(road, middleOf([side.a, side.b]))));
  const front = sides.reduce((best, side) => (distance(side) < distance(best) ? side : best));
  const angle = Math.atan2(front.b.y - front.a.y, front.b.x - front.a.x);
  return bestRectangle(footprint, angle, { width: Infinity, depth: Infinity })!;
}
