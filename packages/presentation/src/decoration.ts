/**
 * What the view adds to a city (PHASE_6_PLAN.md §1.1): lamps, road markings, trees, and something on every empty lot. Nobody
 * in the simulation knows about it. Pure functions; the same city always gets the same decoration.
 */
import { STAGE } from './concert.js';
import { along, areaOf, besides, bestRectangle, chance, contains, cornersOf, distanceTo, lengthOf, middleOf, nearby, type Point, type Rectangle, type Strip } from './geometry.js';
import { PAVEMENT_WIDTH, type Style } from './style.js';
import { SPECIES, type Block, type CityPlan, type Decoration, type FreeLot, type Ground, type House, type Lamp, type Layout, type Marking, type Park, type Patch, type Place, type Surface, type Thing, type Tree, type Use } from './types.js';

interface Site extends Pick<Layout, 'houses' | 'paths'> {
  readonly streets: CityPlan['streets'];
  readonly crossings: CityPlan['crossings'];
  /** The same streets in straight pieces. */
  readonly roads: readonly Strip[];
  readonly grounds: readonly Ground[];
  readonly bounds: Pick<Layout, 'west' | 'east' | 'south' | 'north'>;
  readonly outside?: Block;
  /** Where buses wait at their stops. */
  readonly buses: readonly Rectangle[];
}

/** Metres between two lamps, which stand on the two sides in turn, and from the edge of the road to a lamp. */
const [LAMP_GAP, BESIDE] = [27, 0.6];
/** A lamp that would stand in a waiting bus moves so many metres at most. */
const MOVES = 20;
/** From the middle of a zebra crossing to the front of the first car that waits. The white line is right in front of it, and then come the stripes. */
const STOP_LINE = 1.5;
const [LINE_WIDTH, ZEBRA_WIDTH] = [0.3, 2.3];
/** Without a zebra crossing, the lines of a street begin this far from the middle of the crossing. */
const CORNER = 8;
/** A trunk keeps this far away from houses, and from the edge of its lot. */
export const TREE_ROOM = 2;
/** The room for a parked car, and how many are shown at a building. In a full car park of an office, the others are inside. */
const [CAR_PLACE, MOST_PARKED] = [[5, 2.3], 6] as const;
/** So many of the places at a family house are paved. No more cars stand there. */
export const MOST_AT_HOME = 3;
/** A space in a car park, and the lane between its two rows (the same as in `worldgen`). */
const SPACE = { width: 2.5, depth: 4.8, lane: 6 };
/** From the front of a car park to its first spaces. What is left behind the last ones is room to turn, for cars that come out. */
const BEFORE_SPACES = 2;
/** A row of trees this wide grows around the city. */
const FOREST = 160;

export function decorate(site: Site, style: Style): Decoration {
  const { patches, things, trees, freeLots, parks, bays, parking, waysIn } = groundsOf(site, style);
  const { lamps, markings } = streetsOf(site, waysIn);
  return { lamps, markings: [...markings, ...bays], patches, things, trees: [...trees, ...treesAround(site)], freeLots, parks, parking };
}

function streetsOf({ streets, crossings, roads, houses, buses }: Site, waysIn: readonly Rectangle[]): Pick<Decoration, 'lamps' | 'markings'> {
  const lamps: Lamp[] = [];
  const markings: Marking[] = [];
  const roadsNear = nearby(roads, ({ a, b }) => [a, b], 20);
  const housesNear = nearby(houses, cornersOf, 1);
  const key = ({ x, y }: Point): string => `${x},${y}`;
  /** How many streets leave each crossing. */
  const leaving = new Map<string, number>();
  const reachOf = (path: readonly Point[]): number => roads.find((r) => (r.a === path[0] && r.b === path[1]))!.reach;
  const ways = streets.flatMap(({ path, main }) => {
    const reach = reachOf(path);
    return [{ path, main, reach }, { path: [...path].reverse(), main, reach }];
  });
  for (const { path } of ways) leaving.set(key(path[0]!), (leaving.get(key(path[0]!)) ?? 0) + 1);

  // Each of them goes from the middle of one pavement to the middle of the other one.
  const zebras = crossings.flatMap((crossing) => crossing.streets.map(({ zebra: [a, b] }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, angle: Math.atan2(b.y - a.y, b.x - a.x), width: Math.hypot(b.x - a.x, b.y - a.y) - PAVEMENT_WIDTH - 0.6, depth: ZEBRA_WIDTH, pattern: 'zebra' as const })));
  markings.push(...zebras);
  const zebrasNear = nearby(zebras, (p) => [p], 25);
  const busesNear = nearby(buses, cornersOf, 1);
  /** How far along a way its first zebra crossing is, where people walk and cars stop. */
  const zebraOn = (path: readonly Point[]): number | undefined => {
    const [start] = path as [Point];
    const farTo = (p: Point): number => Math.hypot(p.x - start.x, p.y - start.y);
    const isOn = (p: Point): boolean => {
      const { x, y } = along(path, farTo(p));
      return Math.hypot(p.x - x, p.y - y) < 0.1;
    };
    const found = zebrasNear(start).filter(isOn).map(farTo);
    return found.length === 0 ? undefined : Math.min(...found);
  };

  for (const { path, main, reach } of ways) {
    const length = lengthOf(path);
    // Of each street, this is the first half. The other half belongs to the way back.
    const zebra = zebraOn(path);
    if (zebra !== undefined && zebra + STOP_LINE < length / 2) {
      // Cars come to the crossing on the right side of the way back, which is the left side here.
      const { x, y, angle } = along(path, zebra + STOP_LINE - LINE_WIDTH / 2);
      markings.push({ x: x - (Math.sin(angle) * reach) / 2, y: y + (Math.cos(angle) * reach) / 2, angle: angle + Math.PI / 2, width: reach - 0.6, depth: LINE_WIDTH, pattern: 'line' });
    }
    let from = zebra !== undefined ? zebra + STOP_LINE : leaving.get(key(path[0]!))! > 2 ? CORNER : 0;
    let start = 0;
    for (let i = 1; i < path.length && from < length / 2; i++) {
      const [a, b] = [path[i - 1]!, path[i]!];
      const end = Math.min(start + Math.hypot(b.x - a.x, b.y - a.y), length / 2);
      if (end > from + 0.5) {
        const { x, y, angle } = along(path, (from + end) / 2);
        const line = (side: number, pattern: Marking['pattern']): void => void markings.push({ x: x - Math.sin(angle) * side, y: y + Math.cos(angle) * side, angle, width: end - from, depth: 0.16, pattern });
        line(0, 'middle');
        if (main) for (const side of [-reach / 2, reach / 2]) line(side, 'dashes');
      }
      from = Math.max(from, end);
      start = end;
    }
  }
  for (const { path } of streets) {
    const [length, reach] = [lengthOf(path), reachOf(path)];
    const count = Math.max(1, Math.round(length / LAMP_GAP));
    for (let i = 0; i < count; i++) {
      const lampAt = (far: number): Lamp => {
        const at = along(path, far);
        const angle = at.angle + (i % 2 === 0 ? 0 : Math.PI);
        return { x: at.x + Math.sin(angle) * (reach + BESIDE), y: at.y - Math.cos(angle) * (reach + BESIDE), angle };
      };
      const isFree = (lamp: Lamp): boolean => roadsNear(lamp).every((road) => distanceTo(road, lamp) >= road.reach + BESIDE - 0.2) && housesNear(lamp).every((house) => besides(house, lamp) > 0.3) && waysIn.every((way) => besides(way, lamp) > 0.3);
      const isAtStop = (lamp: Lamp): boolean => busesNear(lamp).some((bus) => besides(bus, lamp) <= 0);
      const far = ((i + 0.5) * length) / count;
      const lamp = lampAt(far);
      if (!isAtStop(lamp)) {
        if (isFree(lamp)) lamps.push(lamp);
        continue;
      }
      // Beside a waiting bus. It moves along the pavement, so that the stop does not become darker.
      for (let step = 1; step <= 2 * MOVES; step++) {
        const moved = [step / 2, -step / 2].map((more) => far + more).filter((to) => to > 0 && to < length).map(lampAt).find((other) => !isAtStop(other) && isFree(other) && zebrasNear(other).every((zebra) => besides(zebra, other) > 1));
        if (moved === undefined) continue;
        lamps.push(moved);
        break;
      }
    }
  }
  return { lamps, markings };
}

/** One number after the other, each from 0 to 1. */
const dice = (seed: number): (() => number) => {
  let n = seed;
  return () => chance(n++);
};

function treeAt({ x, y }: Point, next: () => number, big = 1): Tree {
  const { oak, maple, autumn, birch, fir } = SPECIES;
  return { x, y, species: [oak, oak, maple, maple, autumn, birch, fir][Math.floor(next() * 7)]!, size: big * (0.85 + next() * 0.5) };
}

/** What is on the ground of all lots, with and without a building. */
function groundsOf({ grounds, houses, roads }: Site, style: Style): Pick<Decoration, 'patches' | 'things' | 'trees' | 'freeLots' | 'parks' | 'parking'> & { readonly bays: Marking[]; readonly waysIn: Rectangle[] } {
  const bays: Marking[] = [];
  /** Over the pavement into the car parks. */
  const waysIn: Rectangle[] = [];
  const roadsNear = nearby(roads, ({ a, b }) => [a, b], 20);
  const parking: (Rectangle & Place)[][] = houses.map(() => []);
  const [patches, things, trees, freeLots]: [Patch[], Thing[], Tree[], FreeLot[]] = [[], [], [], []];
  const parks: Park[] = [];
  const housesNear = nearby(houses.filter(({ floors }) => floors > 0), cornersOf, TREE_ROOM + 1);
  for (const [i, { outline, front: lotFront, house }] of grounds.entries()) {
    const next = dice(i * 1000 + 500_000);
    const area = areaOf(outline);
    /** Where no tree grows and no hedge stands. */
    const taken: Rectangle[] = house === undefined ? [] : [house];
    const middle = middleOf(outline);
    const front = house?.angle ?? lotFront;
    const ground = (surface: Surface): void => void patches.push({ outline, surface });
    const place = (rectangle: Rectangle, surface: Surface): void => {
      patches.push({ outline: cornersOf(rectangle), surface, over: true });
      taken.push(rectangle);
    };
    /** The largest rectangle in the lot, made smaller. */
    const inner = (part: number, most = Infinity): Rectangle => {
      const whole = bestRectangle(outline, front, { width: Infinity, depth: Infinity }) ?? { ...middle, angle: front, width: 1, depth: 1 };
      return { ...whole, width: Math.min(most, whole.width * part), depth: Math.min(most, whole.depth * part) };
    };
    /** A box in a rectangle, from its middle to the right and to the back. */
    const put = (on: Rectangle, right: number, back: number, width: number, depth: number, height: number, kind: Thing['kind'], from = 0): void => {
      const [c, s] = [Math.cos(on.angle), Math.sin(on.angle)];
      things.push({ x: on.x + right * c - back * s, y: on.y + right * s + back * c, angle: on.angle, width, depth, height, kind, from });
    };
    const grow = (each: number, inside: readonly Point[] = outline, big = 1): void => {
      const [xs, ys] = [inside.map((p) => p.x), inside.map((p) => p.y)];
      const [west, south] = [Math.min(...xs), Math.min(...ys)];
      const [width, height] = [Math.max(...xs) - west, Math.max(...ys) - south];
      const wanted = Math.min(40, Math.round(areaOf(inside) / each + next() - 0.5));
      const grown: Point[] = [];
      for (let tries = 0; grown.length < wanted && tries < wanted * 6; tries++) {
        const p = { x: west + next() * width, y: south + next() * height };
        const isFree = contains(inside, p) && outline.every((q, k) => distanceTo({ a: q, b: outline[(k + 1) % outline.length]! }, p) > TREE_ROOM / 2) && taken.every((r) => besides(r, p) > 0.7) && housesNear(p).every((h) => besides(h, p) > TREE_ROOM) && grown.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 3.5);
        if (!isFree) continue;
        grown.push(p);
        trees.push(treeAt(p, next, big));
      }
    };
    const bench = (on: Rectangle, right: number, back: number): void => {
      put(on, right, back, 1.8, 0.5, 0.12, 'wood', 0.4);
      put(on, right, back + 0.25, 1.8, 0.08, 0.45, 'wood', 0.52);
      for (const side of [-0.7, 0.7]) put(on, right + side, back, 0.1, 0.45, 0.4, 'metal');
    };
    /** Along the sides of the lot, except at the street, and around everything that is there. */
    const hedge = (): void => {
      outline.forEach((p, k) => {
        const q = outline[(k + 1) % outline.length]!;
        const angle = Math.atan2(q.y - p.y, q.x - p.x);
        if (Math.cos(angle - front) > 0.7) return;
        const length = Math.hypot(q.x - p.x, q.y - p.y);
        const at = (far: number): Point => ({ x: p.x + Math.cos(angle) * far - Math.sin(angle) * 0.35, y: p.y + Math.sin(angle) * far + Math.cos(angle) * 0.35 });
        let begin: number | undefined;
        for (let far = 0.6; far <= length; far += 0.5) {
          const isFree = far < length - 0.6 && taken.every((r) => besides(r, at(far)) > 0.6);
          if (isFree) begin ??= far;
          else if (begin !== undefined) {
            if (far - begin > 1.5) things.push({ ...at((begin + far - 0.5) / 2), angle, width: far - 0.5 - begin, depth: 0.7, height: 1 + next() * 0.3, kind: 'hedge' });
            begin = undefined;
          }
        }
      });
    };

    if (house !== undefined) {
      if (house.type === 'park') {
        ground('grass');
        const { x, y, width, depth } = inner(1);
        const size = Math.sqrt(area);
        // Two ways that meet at a small square.
        for (const angle of [front, front + Math.PI / 2]) place(clip(outline, { x, y, angle, width: size * 3, depth: 2.4 }), 'gravel');
        place({ x, y, angle: front, width: 8, depth: 8 }, 'paving');
        const well = { x, y, angle: front, width: 3, depth: 3 };
        fountain(well);
        for (const side of [-1, 1]) bench(well, side * 2.8, 3.4);
        taken[0] = well;
        // At the back, no tree stands in the way of a stage.
        const back = depth / 2 - STAGE.depth / 2 - 1;
        const stage = { x: x - Math.sin(front) * back, y: y + Math.cos(front) * back, angle: front, width: Math.min(STAGE.width, width), depth: STAGE.depth };
        parks.push({ facility: house.facility, outline, stage, taken: [well, ...[-1, 1].map((side) => ({ ...well, x: x + side * 2.8 * Math.cos(front) - 3.4 * Math.sin(front), y: y + side * 2.8 * Math.sin(front) + 3.4 * Math.cos(front), width: 1.8, depth: 0.6 }))] });
        taken.push(stage);
        grow(55, outline, 1.15);
      } else if (house.type === 'swimming-pool') {
        ground('paving');
        place({ ...house, width: house.width * 0.75, depth: house.depth * 0.6 }, 'water');
        grow(120);
      } else if (house.spaces !== undefined) {
        ground('asphalt');
        carPark(house, house.spaces);
        hedge();
      } else if (next() < style.green) {
        ground('grass');
        const [c, s] = [Math.cos(front), Math.sin(front)];
        // From the door to the street, up to the pavement.
        const reach = outline.map((p) => (p.x - house.x) * s - (p.y - house.y) * c).reduce((x, y) => Math.max(x, y), 0) - house.depth / 2;
        if (reach > 1) place({ x: house.x + s * (house.depth / 2 + reach / 2), y: house.y - c * (house.depth / 2 + reach / 2), angle: front, width: 1.6, depth: reach }, 'paving');
        park(house);
        if (house.type === 'house') paveDrives(house);
        if (style.hedges && house.pitched) hedge();
        grow(style.hedges ? 75 : 95);
      } else {
        park(house);
        grow(260);
      }
      continue;
    }

    let use = pickUse(style.free, next());
    // A small or narrow lot is always a garden.
    const room = inner(1);
    if (Math.min(room.width, room.depth) < 11) use = 'garden';
    freeLots.push({ outline, use });
    if (use === 'garden' || use === 'meadow') {
      ground('grass');
      if (use === 'meadow' && room.width > 6) {
        place(clip(outline, { ...room, width: 200, depth: 1.8, angle: front + 0.5 }), 'gravel');
        bench({ ...room, angle: front + 0.5 }, 0, 1.6);
      } else if (Math.min(room.width, room.depth) > 5) {
        // Beds with flowers and vegetables, and a shed.
        const bed = { ...room, width: Math.min(6, room.width / 2), depth: Math.min(3, room.depth / 3) };
        place(bed, 'soil');
        for (const row of [-1, 0, 1]) put(bed, 0, (row * bed.depth) / 3, bed.width * 0.85, bed.depth * 0.16, 0.35, 'hedge');
        const shed = inner(0.8);
        if (next() < 0.5 && shed.width > 12) {
          put(shed, shed.width / 2 - 1.5, shed.depth / 2 - 1.5, 2.6, 2.2, 2.2, 'wood');
          taken.push(things.at(-1)!);
        }
      }
      if (use === 'garden' && style.hedges) hedge();
      grow(use === 'garden' ? 80 : 60);
    } else if (use === 'courtyard') {
      ground('paving');
      const lawn = inner(0.62);
      patches.push({ outline: cornersOf(lawn), surface: 'grass', over: true });
      for (const side of [-1, 1]) bench(lawn, side * lawn.width * 0.25, lawn.depth / 2 + 0.8);
      grow(55, cornersOf(lawn));
    } else if (use === 'square') {
      ground('paving');
      const well = { ...room, width: 4, depth: 4 };
      taken.push({ ...well, width: 9, depth: 9 });
      fountain(well);
      for (const side of [-1, 1]) bench(well, side * 3.6, 0);
      grow(150);
    } else {
      ground('grass');
      const sand = { ...room, width: Math.min(16, room.width * 0.7), depth: Math.min(12, room.depth * 0.6) };
      place(sand, 'sand');
      // A slide with its ladder, a frame with two swings, and a box with sand.
      const [x, y] = [-sand.width / 4, sand.depth / 5];
      put(sand, x, y, 1.2, 1.2, 0.12, 'toy', 1.6);
      for (const [p, q] of [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as const) put(sand, x + p, y + q, 0.1, 0.1, 2.4, 'metal');
      for (let k = 0; k < 6; k++) put(sand, x, y - 0.8 - k * 0.45, 0.7, 0.47, 0.1, 'toy', 1.5 - k * 0.27);
      const swing = sand.width / 5;
      for (const side of [-1.8, 1.8]) for (const q of [-0.7, 0.7]) put(sand, swing + side, q, 0.1, 0.1, 2.3, 'metal');
      put(sand, swing, 0, 3.7, 0.12, 0.12, 'metal', 2.3);
      for (const side of [-1.8, 1.8]) put(sand, swing + side, 0, 0.1, 1.5, 0.1, 'metal', 2.25);
      for (const side of [-0.8, 0.8]) {
        put(sand, swing + side, 0, 0.6, 0.25, 0.06, 'toy', 0.5);
        for (const rope of [-0.25, 0.25]) put(sand, swing + side + rope, 0, 0.03, 0.03, 1.8, 'metal', 0.5);
      }
      for (const side of [-1, 1]) bench(sand, side * 2, sand.depth / 2 + 1.2);
      grow(70);
    }

    /** Places for cars beside, in front of and behind a house. */
    function park(home: Rectangle & { readonly facility: number }): void {
      const [wide, deep, [long, broad]] = [home.width / 2, home.depth / 2, CAR_PLACE];
      const row = (count: number, at: (k: number) => readonly [right: number, back: number]): (readonly [number, number])[] => Array.from({ length: Math.max(0, Math.floor(count)) }, (_, k) => at(k));
      const places = [
        ...[1, -1].flatMap((side) => row((2 * deep) / long, (k) => [side * (wide + broad / 2 + 0.3), (k + 0.5) * long - deep])),
        ...[-1, 1].flatMap((side) => row((2 * wide) / broad, (k) => [(k + 0.5) * broad - wide, side * (deep + long / 2 + 0.3)])),
      ];
      const [c, s] = [Math.cos(home.angle), Math.sin(home.angle)];
      for (const [right, back] of places) {
        if (parking[home.facility]!.length === MOST_PARKED) return;
        const place = { x: home.x + right * c - back * s, y: home.y + right * s + back * c, angle: home.angle + Math.PI / 2, width: long, depth: broad };
        const isFree = cornersOf(place).every((p) => contains(outline, p)) && taken.slice(1).every((other) => cornersOf(other).every((p) => besides(place, p) > 0) && cornersOf(place).concat(place).every((p) => besides(other, p) > 0)) && housesNear(place).every((other) => other === home || cornersOf(place).concat(place).every((p) => besides(other, p) > 0));
        if (!isFree) continue;
        parking[home.facility]!.push(place);
        taken.push(place);
      }
    }

    /** From the street to the places where the cars of a family house stand, or only these places where the house is in between. */
    function paveDrives(home: House): void {
      const [c, s, half] = [Math.cos(home.angle), Math.sin(home.angle), CAR_PLACE[1] / 2];
      /** By how far they are to the right: where the drive ends at the street and in the back. */
      const drives = new Map<string, readonly [right: number, begin: number, end: number]>();
      for (const { x, y } of parking[home.facility]!.slice(0, MOST_AT_HOME)) {
        const [right, back] = [(x - home.x) * c + (y - home.y) * s, (y - home.y) * c - (x - home.x) * s];
        const isBehind = back > home.depth / 2 && Math.abs(right) < home.width / 2;
        const isInside = (far: number): boolean => [-half, half].every((side) => contains(outline, { x: home.x + (right + side) * c - far * s, y: home.y + (right + side) * s + far * c }));
        let begin = back - CAR_PLACE[0] / 2;
        while (!isBehind && isInside(begin - 0.2)) begin -= 0.2;
        const key = `${right.toFixed(1)} ${isBehind}`;
        drives.set(key, [right, begin, Math.max(back + CAR_PLACE[0] / 2, drives.get(key)?.[2] ?? -Infinity)]);
      }
      for (const [right, begin, end] of drives.values()) {
        const middle = (begin + end) / 2;
        place({ x: home.x + right * c - middle * s, y: home.y + right * s + middle * c, angle: home.angle, width: CAR_PLACE[1], depth: end - begin }, 'paving');
      }
    }

    /** Two rows of spaces, one on each side of a lane that begins at the street. The spaces count from there, and go from side to side. */
    function carPark(on: House, spaces: number): void {
      const [c, s] = [Math.cos(on.angle), Math.sin(on.angle)];
      const at = (right: number, back: number): Point => ({ x: on.x + right * c - back * s, y: on.y + right * s + back * c });
      const first = BEFORE_SPACES - on.depth / 2;
      const edge = -on.depth / 2;
      /** How far it is from the front to the nearest road, up to `more` metres before its edge. */
      const reach = (right: number, more: number): number => {
        const isClear = (forward: number): boolean => {
          const p = at(right, edge - forward);
          return roadsNear(p).every((road) => distanceTo(road, p) > road.reach + more);
        };
        let forward = 0;
        while (forward < 60 && isClear(forward + 0.1)) forward += 0.1;
        return forward;
      };
      // A little before the pavement, a car that comes out waits.
      const lane = { ...at(0, edge - reach(0, PAVEMENT_WIDTH + 1)), angle: on.angle + Math.PI / 2 };
      const toRoad = reach(0, 0);
      const way = { ...at(0, edge - toRoad / 2), angle: on.angle, width: SPACE.lane, depth: toRoad };
      // The street can be at an angle to the lane.
      const half = SPACE.lane / 2;
      patches.push({ outline: [at(-half, edge - reach(-half, 0)), at(half, edge - reach(half, 0)), at(half, edge), at(-half, edge)], surface: 'asphalt', over: true });
      waysIn.push(way);
      for (const side of [-1, 1]) {
        const right = (side * (SPACE.lane + SPACE.depth)) / 2;
        for (let k = 0; k <= spaces / 2; k++) bays.push({ ...at(right, first + k * SPACE.width), angle: on.angle, width: SPACE.depth, depth: 0.12, pattern: 'line', raised: true });
      }
      for (let k = 0; k < spaces; k++) {
        const side = k % 2 === 0 ? -1 : 1;
        parking[on.facility]!.push({ ...at((side * (SPACE.lane + SPACE.depth)) / 2, first + (Math.floor(k / 2) + 0.5) * SPACE.width), angle: on.angle + (side < 0 ? Math.PI : 0), width: SPACE.depth, depth: SPACE.width, lane });
      }
    }

    function fountain(well: Rectangle): void {
      const [w, edge] = [well.width, 0.35];
      patches.push({ outline: cornersOf({ ...well, width: w - edge, depth: w - edge }), surface: 'water', over: true });
      for (const side of [-1, 1]) {
        put(well, 0, (side * (w - edge)) / 2, w, edge, 0.5, 'stone');
        put(well, (side * (w - edge)) / 2, 0, edge, w - 2 * edge, 0.5, 'stone');
      }
      put(well, 0, 0, 0.5, 0.5, 1.5, 'stone');
      put(well, 0, 0, 1.3, 1.3, 0.15, 'stone', 1.1);
    }
  }
  return { patches, things, trees, freeLots, parks, bays, parking, waysIn };
}

/** A rectangle that goes from side to side of a lot, through its own middle, and never out of the lot. */
function clip(outline: readonly Point[], { x, y, angle, width, depth }: Rectangle): Rectangle {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const reach = (way: number): number => {
    for (let far = 0; ; far += 0.5) {
      const isInside = [-1, 1].every((side) => contains(outline, { x: x + way * (far + 0.5) * c - (side * depth * s) / 2, y: y + way * (far + 0.5) * s + (side * depth * c) / 2 }));
      if (!isInside || far >= width / 2) return far;
    }
  };
  const [back, ahead] = [reach(-1), reach(1)];
  return { x: x + ((ahead - back) / 2) * c, y: y + ((ahead - back) / 2) * s, angle, width: back + ahead, depth };
}

/** Picks one of the uses. The numbers say how common each one is, and together they are 1. */
function pickUse(uses: Style['free'], part: number): Use {
  let left = part;
  for (const [use, share] of Object.entries(uses) as [Use, number][]) {
    left -= share;
    if (left < 0) return use;
  }
  return 'garden';
}

/** Trees on the land around the city, and wherever else there are no lots, such as in the district. */
function treesAround({ roads, houses, paths, grounds, bounds, outside }: Site): Tree[] {
  const next = dice(1);
  const roadsNear = nearby(roads, ({ a, b }) => [a, b], 20);
  const housesNear = nearby(houses, cornersOf, TREE_ROOM + 1);
  const pathsNear = nearby(paths, (path) => path, 5);
  const lotsNear = nearby(grounds, ({ outline }) => outline, 5);
  const [width, height] = [bounds.east - bounds.west + 2 * FOREST, bounds.north - bounds.south + 2 * FOREST];
  const trees: Tree[] = [];
  for (let i = Math.round((width * height) / 320); i > 0; i--) {
    const p = { x: bounds.west - FOREST + next() * width, y: bounds.south - FOREST + next() * height };
    const tree = treeAt(p, next, 1.2);
    const isFree =
      roadsNear(p).every((road) => distanceTo(road, p) > road.reach + PAVEMENT_WIDTH + 1) &&
      housesNear(p).every((house) => besides(house, p) > TREE_ROOM) &&
      pathsNear(p).every(([a, b]) => distanceTo({ a, b }, p) > 3) &&
      lotsNear(p).every(({ outline }) => !contains(outline, p) && outline.every((a, k) => distanceTo({ a, b: outline[(k + 1) % outline.length]! }, p) > 2)) &&
      (grounds.length === 0 || outside === undefined || !contains(outside.ground, p));
    if (isFree) trees.push(tree);
  }
  return trees;
}
