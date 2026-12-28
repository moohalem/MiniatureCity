/** The buildings of a generated city on their lots (PR_5_PLAN.md of Phase 2, §2). */
import { createRng, err, ok, type Result } from '@cityscape/kernel';
import { CAPACITY_ROLES, type CapacityRole, type WorldIssue, type WorldParts } from '@cityscape/world';
import { mainStreet, round, shuffle, type Board, type BoardLot, type Place, type Point, type Street } from './board.js';
import type { Buildings, Character, CitySize } from './characters.js';
import type { FacilityTypeCapacity } from './district.js';

/** The types of the homes in the `core` pack. */
export const [APARTMENTS, HOUSE] = ['apartments', 'house'];
const CAR_PARK = 'car-park';

/** A car park, in metres: how wide and deep a space is, the lane between its two rows, and what stays free of spaces at the ends of the lane. */
const SPACE = { width: 2.5, depth: 4.8, lane: 6, ends: 4 };
/** A strip of a car park with a hedge, in metres. */
const EDGE = 1;
/** A street bends up to this far into the front of a lot, in metres. */
const BEND = 0.7;
/** A car park so near to a building counts for it, in metres. */
const NEAR = 150;
/** Half the length of a platform, and from the track to the outer edge of its roof with some room, in metres. */
const PLATFORM = { half: 31, reach: 7 };

/** The node on a street that is `quarter` quarters of the way to its end. */
export type NodeOn = (street: Street, quarter: number) => number;

export interface StreetWidths {
  readonly road: { readonly mainStreet: number; readonly otherStreets: number };
  readonly pavement: number;
}

/** A building to be placed: the index of its type, and how many times the capacity of the type it has. */
interface Plan {
  readonly type: number;
  readonly times: number;
}

/** What stands in the city, in the order in which it is placed. */
interface Plans {
  readonly onMain: Plan[];
  readonly offMain: Plan[];
  readonly homes: Plan[];
  /** The building of the fire engine and the police car. */
  readonly station: Plan;
  readonly carPark: number;
}

function plansOf(buildings: Buildings, { apartments, mainStreet: share }: Character, { people }: CitySize, types: readonly FacilityTypeCapacity[]): Result<Plans, readonly WorldIssue[]> {
  const issues: WorldIssue[] = [];
  const typeOf = (id: string): number => {
    const type = types.findIndex((t) => t.id === id);
    if (type < 0) issues.push({ path: 'facilities', message: `no facility type '${id}'` });
    return Math.max(0, type);
  };
  const thousands = people / 1000;
  const some = (count: number, id: string, times = 1): Plan[] => {
    const type = typeOf(id);
    return Array.from({ length: count }, () => ({ type, times }));
  };
  const onMain: Plan[] = [];
  const offMain: Plan[] = [];
  for (const { type, count, times } of buildings.businesses) {
    const all = count * thousands;
    const main = round((share * all) / 100);
    onMain.push(...some(main, type, times));
    offMain.push(...some(all - main, type, times));
  }
  for (const { type, count, times } of [...buildings.schools, ...buildings.parks]) offMain.push(...some(count * thousands, type, times));

  const [large, small] = [APARTMENTS, HOUSE].map((id) => types[typeOf(id!)]?.capacity.resident ?? 1) as [number, number];
  const beds = buildings.beds * thousands;
  const blocks = round((beds * apartments) / 100 / large);
  const homes = [...some(blocks, APARTMENTS!), ...some(Math.max(0, Math.ceil((beds - blocks * large) / small)), HOUSE!)];
  const [station, carPark] = [{ type: typeOf(buildings.station), times: 1 }, typeOf(CAR_PARK)];
  return issues.length > 0 ? err(issues) : ok({ onMain, offMain, homes, station, carPark });
}

/** Every building takes one free lot, and some of the others become car parks. No apartments are beside a platform, because a house there is low. */
export function placeBuildings(
  board: Board,
  lots: readonly BoardLot[],
  place: Place,
  nodeOn: NodeOn,
  { buildings, character, size, types, widths, seed, isAtPlatform }: { readonly buildings: Buildings; readonly character: Character; readonly size: CitySize; readonly types: readonly FacilityTypeCapacity[]; readonly widths: StreetWidths; readonly seed: number; readonly isAtPlatform: (footprint: readonly Point[]) => boolean },
): Result<WorldParts['facilities'], readonly WorldIssue[]> {
  const plans = plansOf(buildings, character, size, types);
  if (!plans.ok) return plans;
  const { onMain, offMain, homes, station, carPark } = plans.value;
  const rng = createRng(seed, 'buildings');
  const line = mainStreet(board);
  const isMain = ({ outline: [a, b] }: BoardLot): boolean => a![1] === line && b![1] === line;
  /** How far the middle of the front is from the middle of the street, on the board. Equal ones keep the order of the lots. */
  const fromMiddle = ({ outline: [a, b] }: BoardLot): number => Math.abs((a![0] + b![0]) / 2 - board.nx / 2);
  const main = lots.filter(isMain).sort((a, b) => fromMiddle(a) - fromMiddle(b));
  const others = lots.filter((lot) => !isMain(lot));
  if (onMain.length > main.length) return err([{ path: 'lots', message: `has ${main.length} on the main street, but ${onMain.length} buildings belong there` }]);
  const needed = onMain.length + offMain.length + homes.length + 1;
  if (needed > lots.length || offMain.length > others.length) return err([{ path: 'lots', message: `has ${lots.length}, which is not enough for ${needed} buildings` }]);

  /** Takes a random one out of the free lots. */
  const take = (free: BoardLot[]): BoardLot => free.splice(rng.int(0, free.length), 1)[0]!;
  shuffle(onMain, rng);
  const sites = [...onMain.map((_, i) => main[i]!), ...offMain.map(() => take(others))];
  const free = [...main.slice(onMain.length), ...others];
  const homeSites = homes.map(() => take(free));
  const isLow = homeSites.map((lot) => isAtPlatform(buildingOn(lot, place)));
  homes.forEach(({ type }, i) => {
    if (types[type]!.id !== APARTMENTS || !isLow[i]) return;
    const other = homes.findIndex((home, k) => types[home.type]!.id === HOUSE && !isLow[k]);
    if (other >= 0) [homeSites[i], homeSites[other], isLow[i], isLow[other]] = [homeSites[other]!, homeSites[i]!, false, true];
  });
  sites.push(...homeSites, take(free));

  const facilities = [...onMain, ...offMain, ...homes, station].map(({ type, times }, i) => ({ type, footprint: buildingOn(sites[i]!, place), entrances: [entranceOf(sites[i]!, nodeOn)], capacity: capacityOf(types[type]!, times) }));
  const count = round((free.length * character.carParks) / 100);
  shuffle(free, rng);
  const places = free.flatMap((lot) => {
    const footprint = carParkIn(insideOf(lot, place, line, widths));
    const spaces = footprint === undefined ? 0 : spacesOf(footprint);
    return footprint !== undefined && spaces > 0 ? [{ type: carPark, footprint, entrances: [entranceOf(lot, nodeOn)], capacity: capacityOf(types[carPark]!, 1), spaces }] : [];
  });
  return ok([...facilities, ...chooseCarParks(places, facilities, count, character.cars)]);
}

const capacityOf = ({ capacity }: FacilityTypeCapacity, times: number): Record<CapacityRole, number> =>
  Object.fromEntries(CAPACITY_ROLES.map((role) => [role, capacity[role] * times])) as Record<CapacityRole, number>;

/** How many cars stand in two rows, one on each side of a lane that begins at the front. */
const spacesOf = ([, b, c]: readonly Point[]): number => 2 * Math.max(0, Math.floor((distance(b!, c!) - SPACE.ends) / SPACE.width));

/** First the lots around the buildings where many people work, until there are enough spaces for their cars, and then the others in the order of the list. */
function chooseCarParks<T extends WorldParts['facilities'][number]>(places: readonly T[], buildings: WorldParts['facilities'], count: number, cars: number): T[] {
  const far = (a: WorldParts['facilities'][number], b: WorldParts['facilities'][number]): number => distance(a.footprint[0]!, b.footprint[0]!);
  /** For each place, how many of its spaces no building counts with yet. */
  const left = places.map(({ spaces }) => spaces!);
  const chosen: number[] = [];
  for (const building of buildings.filter(({ capacity }) => capacity.staff > 0).sort((a, b) => b.capacity.staff - a.capacity.staff)) {
    let missing = Math.ceil((building.capacity.staff * cars) / 100);
    const near = places.map((_, i) => i).filter((i) => far(places[i]!, building) < NEAR);
    near.sort((a, b) => Number(chosen.includes(b)) - Number(chosen.includes(a)) || far(places[a]!, building) - far(places[b]!, building));
    for (const i of near) {
      if (missing === 0) break;
      if (!chosen.includes(i)) {
        if (chosen.length === count) break;
        chosen.push(i);
      }
      const taken = Math.min(missing, left[i]!);
      left[i]! -= taken;
      missing -= taken;
    }
  }
  return [...chosen.map((i) => places[i]!), ...places.filter((_, i) => !chosen.includes(i))].slice(0, count);
}

/** Is a building so near to a platform of the train that it has to be low? */
export function atPlatform(lines: NonNullable<WorldParts['lines']>): (footprint: readonly Point[]) => boolean {
  const platforms = lines.filter(({ kind }) => kind === 'train').flatMap(({ path, stops }) =>
    stops.flatMap(({ at }) => {
      const stop = path[at]!;
      // The way there and the way back are the same track. At an end of it, the platform goes on beyond the stop.
      const [next, before] = [path[at + 1], path[at - 1]].map((p) => p && { x: (p.x - stop.x) / distance(p, stop), y: (p.y - stop.y) / distance(p, stop) });
      const [ahead, back] = [next ?? { x: -before!.x, y: -before!.y }, before ?? { x: -next!.x, y: -next!.y }];
      return [ahead, back].map(({ x, y }) => ({ a: stop, b: { x: stop.x + x * PLATFORM.half, y: stop.y + y * PLATFORM.half } }));
    }),
  );
  return (footprint) =>
    footprint.some((p, i) => {
      const q = footprint[(i + 1) % footprint.length]!;
      return [0, 0.25, 0.5, 0.75].some((part) => platforms.some((platform) => toLine(platform, { x: p.x + (q.x - p.x) * part, y: p.y + (q.y - p.y) * part }) < PLATFORM.reach));
    });
}

function distance(a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  return Math.sqrt(dx * dx + dy * dy);
}

/** From a point to the nearest one of the line from `a` to `b`. */
function toLine({ a, b }: { readonly a: Point; readonly b: Point }, p: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const part = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return distance(p, { x: a.x + dx * part, y: a.y + dy * part });
}

/** The part of the lot between these shares of its width and of its depth. Its first side is towards the street. */
function on({ outline }: BoardLot, place: Place, [left, right]: readonly [number, number], [front, back]: readonly [number, number]): Point[] {
  const [[as, at], [bs, bt], , [ds, dt]] = outline as readonly [BoardLot['outline'][0], BoardLot['outline'][0], BoardLot['outline'][0], BoardLot['outline'][0]];
  const inside = (width: number, depth: number): Point => place(as + (bs - as) * width + (ds - as) * depth, at + (bt - at) * width + (dt - at) * depth);
  return [inside(left, front), inside(right, front), inside(right, back), inside(left, back)];
}

/** The lot without the halves of the streets around it, which end at their middle, and without a strip along the other lots. */
function insideOf(lot: BoardLot, place: Place, mainLine: number, { road, pavement }: StreetWidths): Point[] {
  const [a, b, c, d] = on(lot, place, [0, 1], [0, 1]) as [Point, Point, Point, Point];
  const area = Math.abs((c.x - a.x) * (d.y - b.y) - (d.x - b.x) * (c.y - a.y)) / 2;
  /** How much of the way to the other side the strip along the side from corner `i` takes. */
  const strip = (i: number, sides: number, more = 0): number => {
    const [[s, t], [u, v]] = [lot.outline[i]!, lot.outline[(i + 1) % 4]!];
    const isMain = t === v && t === mainLine;
    const isStreet = (s === u && Number.isInteger(s)) || (t === v && Number.isInteger(t));
    return (((isStreet ? (isMain ? road.mainStreet : road.otherStreets) / 2 + pavement + EDGE : EDGE) + more) * sides) / (2 * area);
  };
  const [across, along] = [distance(a, b) + distance(c, d), distance(b, c) + distance(d, a)];
  return on(lot, place, [strip(3, along), 1 - strip(1, along)], [strip(0, across, BEND), 1 - strip(2, across)]);
}

/** The longest rectangle along the middle line of a lot that is wide enough for two rows of cars and a lane. */
function carParkIn(lot: readonly Point[]): Point[] | undefined {
  const [a, b, c, d] = lot as readonly [Point, Point, Point, Point];
  const [front, back] = [{ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { x: (c.x + d.x) / 2, y: (c.y + d.y) / 2 }];
  const long = distance(front, back);
  const [x, y] = [(back.x - front.x) / long, (back.y - front.y) / long];
  const half = SPACE.depth + SPACE.lane / 2;
  /** Seen from the street, the left and the right long side begin here. */
  const [left, right] = [-half, half].map((aside) => ({ x: front.x + y * aside, y: front.y - x * aside })) as [Point, Point];
  let [begin, end] = [-long, 2 * long];
  for (const start of [left, right]) {
    lot.forEach((p, i) => {
      const q = lot[(i + 1) % lot.length]!;
      // How far `start` is inside of this side of the lot, and how much further each metre goes.
      const inside = (q.x - p.x) * (start.y - p.y) - (q.y - p.y) * (start.x - p.x);
      const grows = (q.x - p.x) * y - (q.y - p.y) * x;
      if (grows > 0) begin = Math.max(begin, -inside / grows);
      else if (grows < 0) end = Math.min(end, -inside / grows);
      else if (inside < 0) end = -Infinity;
    });
  }
  if (end <= begin) return undefined;
  return ([[left, begin], [right, begin], [right, end], [left, end]] as const).map(([p, far]) => ({ x: p.x + x * far, y: p.y + y * far }));
}

/** The middle 70% of the width of the lot, and from 20% to 70% of its depth. */
const buildingOn = (lot: BoardLot, place: Place): Point[] => on(lot, place, [0.15, 0.85], [0.2, 0.7]);

/** The nearest of the three points between the crossings of its street. A half goes up, so to the east or the north. */
function entranceOf({ outline }: BoardLot, nodeOn: NodeOn): number {
  const [[as, at], [bs, bt]] = outline as readonly [BoardLot['outline'][0], BoardLot['outline'][0]];
  const [s, t] = [(as + bs) / 2, (at + bt) / 2];
  const east = at === bt;
  const street = { i: Math.floor(s), j: Math.floor(t), east };
  return nodeOn(street, Math.min(3, Math.max(1, round((east ? s - street.i : t - street.j) * 4))));
}
