/**
 * Where the stairs and pillars of the stations stand (PHASE_7_PLAN.md §5.3). Pure functions; `u` is a place along the track, seen from the middle of the
 * station, and `v` one to its left. `station-shape.ts` draws them.
 */
import { along, besides, cornersOf, distanceTo, type Point, type Rectangle, type Strip } from './geometry.js';
import { roofOf, wallsOf } from './pick.js';
import { BAY, PAVEMENT_WIDTH } from './style.js';
import type { CityPlan, House, Place, Stair, Station } from './types.js';

/** From the ground to the platform. From the middle of the track to both edges of a platform, and from the middle of a station to its end. In metres. */
export const [TOP, INNER, EDGE, HALF_LONG] = [10, 1.65, 5.25, 31];
/** How far the stairs go along the pavement, with a landing in the middle, and how wide they are. */
export const [RUN, LANDING, WIDE] = [16, 1.4, 1.5];
/** From the kerb to the stairs, a little more where the street bends. 1.2 to 1.5 m of the pavement stay free behind them. */
const KERB_GAPS = [0, 0.15, 0.3] as const;
/** The top of the stairs is so far from the platform at most, and at least. */
const BRIDGE = [0.9, 14] as const;
/** Only where there is no other place for any stairs. */
const LONGEST_BRIDGE = 20;
/** Half of the width of the roof over the stairs, and half of the width, half of the length and the height of the one over the platforms. */
export const ROOFS = { glass: { stairs: 0.8, wide: 5.7, long: 27.8, up: 6 }, brick: { stairs: 0.8, wide: 5.95, long: 25.3, up: 6.4 }, garden: { stairs: 0.8, wide: 6.65, long: 28, up: 6 } } as const;
const SHOPS = ['grocery', 'general-store', 'cafe'];

/** Something with straight walls: its corners, and from where to where it goes up. */
export interface Solid {
  readonly what: string;
  readonly corners: readonly Point[];
  readonly from: number;
  readonly to: number;
}

/** Everything of a house that something else could touch: walls, the roof with its eaves, the doorstep and the awning. */
export function solidsOf(house: House): Solid[] {
  const { x, y, angle, width, depth, pitched, type } = house;
  const walls = wallsOf(house);
  const before = (far: number, wide: number, deep: number): Point[] => cornersOf({ x: x + Math.sin(angle) * (depth / 2 + far), y: y - Math.cos(angle) * (depth / 2 + far), angle, width: wide, depth: deep });
  const [along, across] = !pitched ? [0.4, 0.2] : width >= depth ? [0.6, 0.9] : [0.9, 0.6];
  return [
    { what: 'walls', corners: cornersOf(house), from: 0, to: walls },
    { what: 'roof', corners: cornersOf({ ...house, width: width + along, depth: depth + across }), from: walls, to: walls + roofOf(house) + 1.1 },
    { what: 'doorstep', corners: before(0.5, 2, 1), from: 0, to: 2.3 },
    ...(SHOPS.includes(type) ? [{ what: 'awning', corners: before(0.7, width * 0.92, 1.4), from: 2.65, to: 3.65 }] : []),
  ];
}

/** Do two convex polygons have no point in common? */
const areApart = (a: readonly Point[], b: readonly Point[]): boolean =>
  [[a, b], [b, a]].some(([one, other]) =>
    one!.some((p, i) => {
      const q = one![(i + 1) % one!.length]!;
      return other!.every((r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) <= 1e-6);
    }),
  );
export const touches = (a: Solid, b: Solid): boolean => a.from < b.to - 0.02 && b.from < a.to - 0.02 && !areApart(a.corners, b.corners);

/** A point of a station, `u` along the track and `v` to its left. */
export const inStation = ({ x, y, angle }: Pick<Station, 'x' | 'y' | 'angle'>, u: number, v: number): Point => ({ x: x + Math.cos(angle) * u - Math.sin(angle) * v, y: y + Math.sin(angle) * u + Math.cos(angle) * v });
/** A point of the stairs: so far from their top on the way down, and to the left of it. */
export const onStair = ({ top, way }: Pick<Stair, 'top' | 'way'>, far: number, left: number): Point => ({ x: top.x + Math.cos(way) * far - Math.sin(way) * left, y: top.y + Math.sin(way) * far + Math.cos(way) * left });
/** How high the stairs are there. */
export function heightOn(far: number): number {
  const flight = (RUN - LANDING) / 2;
  return far <= 0 ? TOP : far < flight ? TOP - ((far / flight) * TOP) / 2 : far < flight + LANDING ? TOP / 2 : Math.max(0, TOP / 2 - (((far - flight - LANDING) / flight) * TOP) / 2);
}

/** The stairs with their roof, bridge and pillars. */
export function solidsOfStair(station: Pick<Station, 'x' | 'y' | 'angle' | 'design'>, stair: Stair): Solid[] {
  const { u, v, side, way } = stair;
  const half = ROOFS[station.design].stairs;
  const piece = (far: number, width: number, depth: number): Point[] => cornersOf({ ...onStair(stair, far, 0), angle: way, width, depth });
  return [
    { what: 'bridge', corners: cornersOf({ ...inStation(station, u, (side * (EDGE + v)) / 2), angle: station.angle, width: 2.2, depth: v - EDGE + 0.4 }), from: TOP - 0.4, to: TOP + 3.2 },
    ...Array.from({ length: RUN + 3 }, (_, i) => i - 1.8).flatMap((far) => [
      { what: 'stairs', corners: piece(far, 1, WIDE + 0.1), from: Math.max(0, heightOn(far) - 1.1), to: heightOn(far) + 2.4 },
      { what: 'roof of the stairs', corners: piece(far, 1, 2 * half), from: heightOn(far) + 1.7, to: heightOn(far) + 3.8 },
    ]),
    ...SUPPORTS.map((far) => ({ what: 'pillar of the stairs', corners: piece(far, 1.2, WIDE), from: 0, to: heightOn(far) - 0.4 })),
  ];
}
/** The bridge over the track: the platforms go on up to its end, it begins so far from the middle of the station, and it is so high above the platforms, over the train. */
export const BRIDGE_OVER = { from: 30, stairs: 7, to: 38.6, up: 3.9 } as const;
/** The pillars below the stairs stand there. */
export const SUPPORTS = [-1, RUN / 2] as const;

/** The platforms with their roof, and the pillars below them. */
export function solidsOfPlatforms(station: Station): Solid[] {
  const { design, angle, pillars, bridge } = station;
  const at = (u: number, v: number, width: number, depth: number): Point[] => cornersOf({ ...inStation(station, u, v), angle, width, depth });
  const { wide, long, up } = ROOFS[design];
  return [
    { what: 'platform', corners: at(0, 0, 2 * HALF_LONG, 2 * EDGE + 1.1), from: TOP - 2.7, to: TOP + 1.3 },
    { what: 'roof of the platforms', corners: at(0, 0, 2 * long, 2 * wide), from: TOP + 1, to: TOP + up },
    ...(bridge === undefined ? [] : [solidOfBridge(station, bridge)]),
    ...pillars.map(({ u, v }) => ({ what: 'pillar', corners: at(u, v, 1.7, 1.7), from: 0, to: 8 })),
  ];
}

const solidOfBridge = (station: Pick<Station, 'x' | 'y' | 'angle'>, end: -1 | 1): Solid => {
  const { from, to, up } = BRIDGE_OVER;
  return { what: 'bridge over the track', corners: cornersOf({ ...inStation(station, (end * (from + to)) / 2, 0), angle: station.angle, width: to - from, depth: 2 * EDGE + 0.4 }), from: TOP - 2.7, to: TOP + up + 1.3 };
};
/** The end of the station where there is room for a bridge over the track. */
export function bridgeOf(station: Pick<Station, 'x' | 'y' | 'angle' | 'stairs'>, { houses }: Around): Station['bridge'] {
  if (station.stairs.length > 1) return undefined;
  const solids = houses.filter(({ floors }) => floors > 0).flatMap(solidsOf);
  return ([1, -1] as const).find((end) => !solids.some((other) => touches(solidOfBridge(station, end), other)));
}

/** The ground that the stairs take: nobody walks here. */
export const footprintOf = (stair: Stair): Rectangle => ({ ...onStair(stair, (RUN - 1.4) / 2, 0), angle: stair.way, width: RUN + 2, depth: WIDE });

export interface Around {
  readonly roads: readonly Strip[];
  readonly houses: readonly House[];
  /** Where cars stand: nothing may be in their way to the street. */
  readonly parking: readonly (readonly Place[])[];
  readonly zebras: readonly Point[];
  /** Where buses stand at their stops and leave them. */
  readonly bays?: readonly Solid[];
}

/** A bus at its stop reaches over the kerb. From so far before the place where it stands to so far behind it along its way, nothing may be there, so that it can come and leave. It is so high and wide. */
const BUS = { before: 13, behind: 14, up: 3.4, wide: 2.6 } as const;
/** Where several lines stop, a second bus stands behind the first one. */
const SECOND = 11;
export function baysNear(station: Point, { lines, busStops }: Pick<CityPlan, 'lines' | 'busStops'>, roads: readonly Strip[]): Solid[] {
  return busStops.filter(({ x, y }) => Math.hypot(x - station.x, y - station.y) < 100).flatMap(({ x, y, angle, calls }) => {
    const { path, stops } = lines[calls[0]!.line]!;
    const [node, next] = [stops[calls[0]!.stop]!, { x: Math.cos(angle), y: Math.sin(angle) }];
    // The line comes past its stop on the way there and on the way back, and it can turn off here only one time.
    let [start, best] = [0, -Infinity];
    path.slice(1).forEach((p, i) => {
      const a = path[i]!;
      const ahead = ((p.x - a.x) * next.x + (p.y - a.y) * next.y) / Math.hypot(p.x - a.x, p.y - a.y);
      if (a.x === node.x && a.y === node.y && ahead > best) [start, best] = [i, ahead];
    });
    const way = path.slice(start);
    const stands = (x - node.x) * next.x + (y - node.y) * next.y;
    const from = stands - BUS.before - (new Set(calls.map(({ line }) => line)).size > 1 ? SECOND : 0);
    return Array.from({ length: Math.ceil(stands + BUS.behind - from) }, (_, far): Solid => {
      const at = along(way, Math.max(0, from + far + 0.5));
      const road = roads.reduce((best, other) => (distanceTo(other, at) < distanceTo(best, at) ? other : best));
      const right = road.reach - BAY;
      return { what: 'bus', corners: cornersOf({ x: at.x + Math.sin(at.angle) * right, y: at.y - Math.cos(at.angle) * right, angle: at.angle, width: 1.2, depth: BUS.wide }), from: 0, to: BUS.up };
    });
  });
}

/** What is so near to a station that it counts. */
export function around(stop: Point, { roads, houses, parking, zebras }: Around): Around {
  const isNear = (p: Point, reach: number): boolean => Math.hypot(p.x - stop.x, p.y - stop.y) < reach;
  return { roads: roads.filter((road) => distanceTo(road, stop) < 70), houses: houses.filter((house) => isNear(house, 100)), parking: parking.filter(([place]) => place !== undefined && isNear(place, 100)), zebras: zebras.filter((p) => isNear(p, 60)) };
}

/** For each platform, the best stairs: all of them on one pavement beside the kerb, clear of everything, with a short way to the crossing and to the platform. */
export function findStairs(station: Pick<Station, 'x' | 'y' | 'angle' | 'design'>, near: Around): Stair[] {
  const stairs = stairsWithin(station, near, BRIDGE[1]);
  // Where car parks take the pavement on both sides, the stairs begin behind the ways into them.
  return stairs.length > 0 ? stairs : stairsWithin(station, near, LONGEST_BRIDGE);
}

function stairsWithin(station: Pick<Station, 'x' | 'y' | 'angle' | 'design'>, { roads, houses, parking, zebras, bays = [] }: Around, longest: number): Stair[] {
  const [c, s] = [Math.cos(station.angle), Math.sin(station.angle)];
  const local = (p: Point): { u: number; v: number } => ({ u: (p.x - station.x) * c + (p.y - station.y) * s, v: (p.y - station.y) * c - (p.x - station.x) * s });
  const gapTo = (p: Point): number => roads.reduce((least, road) => Math.min(least, distanceTo(road, p) - road.reach), Infinity);
  const built = houses.filter(({ floors }) => floors > 0);
  const solids = [...built.flatMap(solidsOf), ...bays];
  const doors = built.map(({ x, y, angle, depth }) => ({ x: x + Math.sin(angle) * (depth / 2), y: y - Math.cos(angle) * (depth / 2) }));
  const lanes = parking.flatMap(([place]) => place?.lane ?? []);
  const drives = parking.flatMap((places) => places.filter(({ lane }) => lane === undefined));
  const best = new Map<number, Stair & { readonly cost: number }>();
  for (const { a, b, reach } of roads) {
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1) continue;
    const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
    for (const beside of [-1, 1]) for (const way of [-1, 1]) for (const gapAtKerb of KERB_GAPS) {
      const off = beside * (reach + gapAtKerb + WIDE / 2);
      for (let from = 0; from <= length; from += 0.5) {
        const at = (far: number, left = 0): Point => ({ x: a.x + dx * (from + way * far) - dy * (off + left), y: a.y + dy * (from + way * far) + dx * (off + left) });
        const { u, v } = local(at(-1));
        const side = Math.sign(v) as -1 | 1;
        const bridge = Math.abs(v) - EDGE;
        if (Math.abs(u) > HALF_LONG - 1.5 || bridge < BRIDGE[0] || bridge > longest) continue;
        const foot = at(RUN);
        // Somebody at a door, and a car on its way to its place, would have to go around the stairs.
        const isBefore = (p: Point, room: number, deep: number): boolean => {
          const [along, left] = [(p.x - at(0).x) * dx * way + (p.y - at(0).y) * dy * way, Math.abs((p.y - a.y) * dx - (p.x - a.x) * dy - off)];
          return along > -2 - room && along < RUN + 0.5 + room && left < deep && Math.sign((p.y - a.y) * dx - (p.x - a.x) * dy) === beside;
        };
        const cost = bridge + Math.abs(u) * 0.25 + Math.hypot(foot.x - station.x, foot.y - station.y) * 0.3 + gapAtKerb * 8;
        if ((best.get(side)?.cost ?? Infinity) <= cost) continue;
        const isOnPavement = Array.from({ length: RUN + 4 }, (_, i) => i - 2).every((far) =>
          [-WIDE / 2, WIDE / 2].every((left) => {
            const [p, gap] = [at(far, left), gapTo(at(far, left))];
            const { u: along, v: across } = local(p);
            const room = EDGE + (far < 0 ? 0 : 0.2);
            return gap > KERB_GAPS[0] - 0.02 && gap < PAVEMENT_WIDTH && (Math.abs(along) >= HALF_LONG + 1 || Math.abs(across) >= room);
          }),
        );
        if (!isOnPavement || lanes.some((p) => isBefore(p, 3.5, 8)) || zebras.some((p) => besides({ ...at((RUN - 1) / 2), angle: Math.atan2(dy * way, dx * way), width: RUN + 3, depth: WIDE }, p) < 0.9)) continue;
        const total = cost + 12 * doors.filter((p) => isBefore(p, 0.8, 12)).length + 40 * Number(drives.some((p) => isBefore(p, 1, 16)));
        if ((best.get(side)?.cost ?? Infinity) <= total) continue;
        const stair = { cost: total, side, top: at(0), foot, way: Math.atan2(dy * way, dx * way), u, v: Math.abs(v), inside: (beside * way) as -1 | 1 };
        const mine = solidsOfStair(station, stair);
        if (!solids.some((other) => mine.some((solid) => touches(solid, other)))) best.set(side, stair);
      }
    }
  }
  return [...best.values()].map(({ cost: _, ...stair }) => stair);
}

/** The pillars that the track has there anyway, without those that touch something, and one more on a side of the crossing that has none. It can stand beside the track, with a beam above it. */
export function pillarsOf(station: Omit<Station, 'pillars'>, old: Station['pillars'], { roads, houses, parking }: Around): Station['pillars'] {
  const solids = houses.filter(({ floors }) => floors > 0).flatMap(solidsOf);
  const lots = houses.filter(({ spaces }) => spaces !== undefined);
  const stairs = station.stairs.map((stair) => ({ a: onStair(stair, -2, 0), b: stair.foot }));
  const lanes = parking.flatMap(([place]) => place?.lane ?? []);
  const isFree = (u: number, v: number): boolean => {
    const p = inStation(station, u, v);
    const pillar = { what: 'pillar', corners: cornersOf({ ...p, angle: station.angle, width: 1.8, depth: 1.8 }), from: 0, to: 8 };
    return stairs.every((stair) => distanceTo(stair, p) > 2) && lots.every((lot) => besides(lot, p) > 0.9) && lanes.every((lane) => besides({ ...lane, width: 12, depth: 5.4 }, p) > 0.9) && !solids.some((other) => touches(pillar, other));
  };
  const pillars = old.filter(({ u, v }) => isFree(u, v));
  for (const end of [-1, 1]) {
    if (pillars.some(({ u }) => u * end > 8 && u * end < 28)) continue;
    let best: { readonly cost: number; readonly u: number; readonly v: number } | undefined;
    for (let far = 8; far <= 29; far += 0.5) for (let v = -4.4; v <= 4.4; v += 0.4) {
      const p = inStation(station, far * end, v);
      const gap = roads.reduce((least, road) => Math.min(least, distanceTo(road, p) - road.reach), Infinity);
      // Better not on the pavement.
      const cost = Math.abs(far - 17) + Math.abs(v) * 2 + (gap < PAVEMENT_WIDTH + 0.9 ? 15 : 0);
      if (gap > 0.9 && cost < (best?.cost ?? Infinity) && isFree(far * end, v)) best = { cost, u: far * end, v };
    }
    if (best !== undefined) pillars.push({ u: best.u, v: best.v });
  }
  return pillars;
}
