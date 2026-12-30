/**
 * Where everything stands in the 3D city, from the answer to `city.map` (PHASE_6_PLAN.md §2). Pure functions, without
 * Three.js: the same city always gives the same layout. Everything is in metres, with `y` to the north.
 */
import { busesAt, placeStops, shelterOf, thingsOf } from './bus-stop.js';
import { decorate } from './decoration.js';
import { areaOf, besides, chance, contains, cornersOf, cutAway, distanceTo, bestRectangle, least, middleOf, nearby, reaches, type Point, type Rectangle, type Strip } from './geometry.js';
import { PAVEMENT_WIDTH, ROAD_WIDTH, styleOf, type Style } from './style.js';
import { EDGE, footprintOf, HALF_LONG, inStation, onStair, RUN, WIDE } from './station.js';
import { belowTrack, buildTrack, isAtTrack } from './track.js';
import type { Block, CityPlan, Ground, House, Layout, Station } from './types.js';

/** Between a house and the next lot. */
const GAP = 0.1;

/** `character` is the id of the city's character, or '' for the authored district. */
export function layoutCity(plan: CityPlan, character: string): Layout {
  // The district has no streets for cars. Its bus drives on a road of its own.
  const streets = plan.streets.length > 0 ? plan.streets : plan.lines.filter(({ kind }) => kind === 'bus').map(({ path }) => ({ path, main: false }));
  const roads = streets.flatMap(({ path, main }): Strip[] => path.slice(1).map((b, i) => ({ a: path[i]!, b, reach: ROAD_WIDTH[main ? 'main' : 'other'] / 2 })));
  const points = [...plan.footways.flat(), ...plan.lots.flat(), ...plan.facilities.flatMap((f) => f.footprint)];
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
  const bounds = { west: least(xs), east: -least(xs.map((x) => -x)), south: least(ys), north: -least(ys.map((y) => -y)) };
  const faces = facesOf(roads);
  const around = faces.find((face) => areaOf(face.map(({ a }) => a)) < 0);
  const outside = around === undefined ? {} : { outside: blockIn(around) };
  const style = styleOf(character);
  const { houses, grounds } = housesOf(plan, roads, style, bounds);
  const paths = plan.streets.length > 0 ? [] : plan.footways.flatMap((path) => besideRoads(path, roads));
  const decoration = decorate({ streets, crossings: plan.crossings, roads, grounds, houses, paths, bounds, buses: plan.busStops.map(busesAt), ...outside }, style);
  const isBelow = isAtTrack(plan);
  const zebras = plan.crossings.flatMap((crossing) => crossing.streets.flatMap(({ zebra }) => zebra));
  const track = buildTrack(plan, { roads, houses, parking: decoration.parking, zebras }, style.stations);
  const isFree = clearOfStations(track.stations);
  const busStops = placeStops(plan.busStops, { roads: nearby(roads, ({ a, b }) => [a, b], 20), houses: nearby(houses, cornersOf, 45), parking: decoration.parking, zebras, stations: track.stations, pillars: track.things.filter(({ from }) => from === 0) });
  const shelters = nearby(busStops.map(shelterOf), cornersOf, 4);
  /** Is no shelter and no sign within `room` metres? */
  const isClear = (p: Point, room: number): boolean => shelters(p).every((shelter) => besides(shelter, p) > room);
  return {
    ...bounds,
    blocks: faces.filter((face) => face !== around).map(blockIn),
    ...outside,
    paths,
    houses,
    ground: style.ground,
    old: style.old ?? false,
    ...decoration,
    trees: decoration.trees.filter((tree) => !isBelow(tree) && isFree(tree, 3.2) && isClear(tree, 1)),
    lamps: decoration.lamps.filter((lamp) => isFree(lamp, 1.6) && isClear(lamp, 0)),
    things: [...decoration.things.filter((thing) => isFree(thing, 1.2) && (thing.kind !== 'hedge' || busStops.every((stop) => besides(thing, stop) > 6 || cornersOf(shelterOf(stop)).every((p) => besides(thing, p) > 0)))), ...track.things, ...busStops.flatMap(thingsOf)],
    stations: track.stations,
    busStops,
  };
}

/** Is nothing of a station within `room` metres? A tree (3 m) also needs the air below the platforms. */
const clearOfStations = (stations: readonly Station[]) => (p: Point, room: number): boolean =>
  stations.every((station) => {
    if (Math.hypot(p.x - station.x, p.y - station.y) > 70) return true;
    const platforms = { ...station, width: 2 * HALF_LONG, depth: 2 * EDGE };
    // Also right in front of the stairs, there is room for people.
    return station.stairs.every((stair) => besides(footprintOf(stair), p) > room - WIDE / 2 && distance(onStair(stair, RUN + 2, 0), p) > room + 0.9) && station.pillars.every(({ u, v }) => distance(inStation(station, u, v), p) > room) && (room < 3 || besides(platforms, p) > 3);
  });
const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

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

/** Where the cars stand is a rectangle already. */
function carPark(footprint: readonly Point[]): Rectangle {
  const [a, b, c] = footprint as readonly [Point, Point, Point, Point];
  return { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2, angle: Math.atan2(b.y - a.y, b.x - a.x), width: Math.hypot(b.x - a.x, b.y - a.y), depth: Math.hypot(c.x - b.x, c.y - b.y) };
}

function housesOf({ facilities, lots, lines }: CityPlan, roads: readonly Strip[], style: Style, { west, east, south, north }: Pick<Layout, 'west' | 'east' | 'south' | 'north'>): { readonly houses: House[]; readonly grounds: Ground[] } {
  const lotsNear = nearby(lots, (lot) => lot, 0);
  // Every road that can reach into a lot is near the middle of the lot.
  const roadsNear = nearby(roads, ({ a, b }) => [a, b], 60);
  const middle = { x: (west + east) / 2, y: (south + north) / 2 };
  const radius = Math.max(east - west, north - south) / 2;

  const built = new Map<readonly Point[], House>();
  const tall = facilities.map(({ type, footprint, spaces }, facility) => {
    const [centre, look] = [middleOf(footprint), style.houses[type] ?? style.other];
    const lot = lotsNear(centre).find((outline) => contains(outline, centre));
    const place = spaces !== undefined ? carPark(footprint) : lot === undefined ? onFootprint(footprint, roads) : inLot(lot, roadsNear(middleOf(lot)), look);
    /** 1 in the middle of the city, and 0 at its edge. */
    const central = Math.max(0, 1 - Math.hypot(centre.x - middle.x, centre.y - middle.y) / radius);
    const [low, high] = look.floors;
    const floors = Math.round(low + (high - low) * chance(facility) + (look.towers ?? 0) * central ** 2);
    const house = { ...place, facility, type, floors, pitched: look.pitched ?? false, ...(spaces === undefined ? {} : { spaces }) };
    if (lot !== undefined) built.set(lot, house);
    return house;
  });
  const houses = belowTrack(tall, { lines });
  const grounds = lots.map((lot) => {
    const house = built.get(lot);
    const outline = freePart(lot, roadsNear(middleOf(lot)).map((road) => ({ ...road, reach: road.reach + PAVEMENT_WIDTH })), 0);
    const [a, b] = lot as readonly [Point, Point];
    return { outline, front: Math.atan2(b.y - a.y, b.x - a.x), ...(house === undefined ? {} : { house: houses[house.facility]! }) };
  });
  return { houses, grounds: grounds.filter(({ outline }) => outline.length > 2) };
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

/** What is left of a lot beside the roads, and `gap` metres inside of its own sides. */
function freePart(lot: readonly Point[], roads: readonly Strip[], gap: number): readonly Point[] {
  const centre = middleOf(lot);
  let free = gap === 0 ? lot : lot.reduce<readonly Point[]>((left, p, i) => cutAway(left, { a: p, b: lot[(i + 1) % lot.length]!, reach: gap }, centre), lot);
  // The cut that costs least comes first. After it, roads that only touch the same corner are often far enough away.
  for (let left = roads; ; ) {
    left = left.filter((road) => reaches(road, free));
    if (left.length === 0) return free;
    free = left.map((road) => cutAway(free, road, centre)).reduce((best, other) => (areaOf(other) > areaOf(best) ? other : best));
  }
}

function besidePavement(lot: readonly Point[], roads: readonly Strip[], { size: [width, depth], garden = 0 }: Style['other']): Rectangle | undefined {
  const [a, b] = lot as readonly [Point, Point];
  const free = freePart(lot, roads, GAP);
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
