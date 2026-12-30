/**
 * Where the sign and the shelter of a bus stop stand (PHASE_7_5_PLAN.md §5.3). Pure functions; `far` is a place along the street, seen from the middle of the
 * place where people wait, in the direction in which the bus drives on, and `back` one away from the road.
 */
import { MOST_AT_HOME } from './decoration.js';
import { BODY } from './apart.js';
import { besides, cornersOf, distanceTo, type Point, type Rectangle, type Strip } from './geometry.js';
import { footprintOf, solidsOf, touches, type Solid } from './station.js';
import { PAVEMENT_WIDTH } from './style.js';
import type { BusStop, CityPlan, House, Place, PlacedStop, Station, Thing } from './types.js';

/** Half of the length of a shelter, from its middle to its posts. Its roof reaches a little further. Beside it is the sign. */
const HALF = 2.2;
/** Nothing is higher, so that it fits below the awning of a shop. */
const HIGH = 2.6;
/** The posts, the sign and the bench are in the back half of the pavement, so far from its middle. */
const [POSTS, BENCH, ROOF] = [1.4, 1.15, [-0.2, 1.48]] as const;
/** The middle of the bench, seen from the middle of the shelter, and half of its length. */
const [BENCH_AT, BENCH_HALF] = [-1, 0.9];
/** The sign is so far in front of the middle of the shelter. */
const SIGN = 2.75;
/** Without a shelter, it stands near the front door of the bus. */
const DOOR = 4;
/** They move so far along the pavement at most, if something is in the way. A sign alone can go a little further. */
const [MOST, SIGN_MOST] = [4, 8];
/** Half of a zebra crossing, a door, a drive and a way into a car park, and a little room beside them. */
const [ZEBRA, DOORWAY, DRIVE, WAY] = [1.6, 0.62, 1.16, 3.05];
/** Doors and places for cars can be so far behind the pavement. */
const DEEP = 45;
/** Buses are 12 m long and 2.6 m wide. Where several lines stop, a second one stands 13 m behind the first. In front, there is room to drive out. */
const BUS = { half: 6, next: 13, wide: 2.6, before: 1, ahead: 3 } as const;
/** So far a bus reaches over the kerb at its stop. */
const OVER = 0.9;

const at = ({ x, y, angle }: BusStop, far: number, back: number): Point => ({ x: x + Math.cos(angle) * far + Math.sin(angle) * back, y: y + Math.sin(angle) * far - Math.cos(angle) * back });
/** The other way round: where a point is, seen from the stop. */
export const seenFromStop = ({ x, y, angle }: BusStop, p: Point): { readonly far: number; readonly back: number } => {
  const [dx, dy, c, s] = [p.x - x, p.y - y, Math.cos(angle), Math.sin(angle)];
  return { far: dx * c + dy * s, back: dx * s - dy * c };
};

/** Where a waiting bus stands, or two of them, and the room that they need to come and leave: no lamp stands here. */
export function busesAt(stop: BusStop): Rectangle {
  const from = -BUS.half - BUS.before - (new Set(stop.calls.map(({ line }) => line)).size > 1 ? BUS.next : 0);
  const to = BUS.half + BUS.ahead;
  // The bus reaches over the kerb.
  return { ...at(stop, (from + to) / 2, OVER - PAVEMENT_WIDTH / 2 - BUS.wide / 2), angle: stop.angle, width: to - from, depth: BUS.wide };
}

export interface Around {
  readonly roads: (p: Point) => readonly Strip[];
  readonly houses: (p: Point) => readonly House[];
  /** For each building, where cars stand beside it. */
  readonly parking: readonly (readonly Place[])[];
  readonly zebras: readonly Point[];
  readonly stations: readonly Station[];
  /** The pillars of the track. */
  readonly pillars: readonly Rectangle[];
}

/** The ground that a shelter or a sign takes. */
const groundOf = (stop: BusStop, far: number, half: number): Rectangle => ({ ...at(stop, far, (ROOF[0] + ROOF[1]) / 2), angle: stop.angle, width: 2 * half, depth: ROOF[1] - ROOF[0] });
const solidsOn = (ground: Rectangle): Solid => ({ what: 'shelter', corners: cornersOf(ground), from: 0, to: HIGH });

/** The places for cars at a building to which a drive leads from the street: those of a family house, and the first one elsewhere. Behind the house, there is none. */
const drivesOf = ({ x, y, angle, width, depth, type }: House, places: readonly Place[]): readonly Place[] =>
  places.slice(0, type === 'house' ? MOST_AT_HOME : 1).filter((p) => {
    const [dx, dy, c, s] = [p.x - x, p.y - y, Math.cos(angle), Math.sin(angle)];
    return p.lane === undefined && (dy * c - dx * s <= depth / 2 || Math.abs(dx * c + dy * s) >= width / 2);
  });

/** Each stop with its sign, and with a shelter if there is room for one. */
export function placeStops(stops: CityPlan['busStops'], { roads, houses, parking, zebras, stations, pillars: columns }: Around): PlacedStop[] {
  const lanes = parking.flatMap(([place]) => place?.lane ?? []);
  return stops.map((stop) => {
    const near = houses(stop).filter(({ floors }) => floors > 0);
    /** Those with their front at this street. The doors and drives of the others lead to another one. */
    const facing = near.filter(({ angle }) => Math.cos(angle - stop.angle) < -0.7);
    /** Where the ways to these points cross the ground from below the roof to 0.8 m behind it. They go in the direction in which the house or the car park looks, which can be at a small angle to the street. */
    const beside = (points: readonly (Point & { readonly from?: Pick<House, 'angle'> })[], deep: number, room: number): { readonly far: number; readonly room: number }[] =>
      points.map(({ from, ...p }) => {
        const { far, back } = seenFromStop(stop, p);
        const slope = from === undefined ? 0 : Math.tan(from.angle - stop.angle);
        return { back, far: far - slope * (back - 1), room: room * Math.hypot(1, slope) + 1.25 * Math.abs(slope) };
      }).filter(({ far, back }) => Math.abs(far) < 30 && back > -PAVEMENT_WIDTH / 2 && back < deep).map((way) => ({ far: way.far, room: way.room }));
    const kept = [
      ...beside(facing.map((from) => ({ from, x: from.x + Math.sin(from.angle) * (from.depth / 2), y: from.y - Math.cos(from.angle) * (from.depth / 2) })), DEEP, DOORWAY),
      ...beside(lanes.map(({ x, y, angle }) => ({ from: { angle: angle - Math.PI / 2 }, x, y })), 6, WAY),
      ...beside(facing.flatMap((from) => drivesOf(from, parking[from.facility] ?? []).map(({ x, y }) => ({ from, x, y }))), DEEP, DRIVE),
      ...beside(zebras, PAVEMENT_WIDTH, ZEBRA),
    ];
    const solids = near.flatMap(solidsOf);
    const stairs = stations.flatMap((station) => (Math.hypot(station.x - stop.x, station.y - stop.y) < 80 ? station.stairs.map(footprintOf) : []));
    const pillars: Point[] = [...columns.filter((p) => Math.hypot(p.x - stop.x, p.y - stop.y) < 15), ...stations.flatMap((station) => (Math.hypot(station.x - stop.x, station.y - stop.y) < 80 ? station.pillars.map(({ u, v }) => ({ x: station.x + Math.cos(station.angle) * u - Math.sin(station.angle) * v, y: station.y + Math.sin(station.angle) * u + Math.cos(station.angle) * v })) : []))];
    const strips = roads(stop);
    /** Is there room for something from `far - half` to `far + half`? */
    const isFree = (far: number, half: number): boolean => {
      if (kept.some((other) => Math.abs(other.far - far) < half + other.room)) return false;
      const ground = groundOf(stop, far, half);
      const corners = cornersOf(ground);
      // Beside a slight bend, it is a little nearer to the road or to the lots.
      const isOnPavement = corners.every((p) => {
        const gap = Math.min(...strips.map((road) => distanceTo(road, p) - road.reach));
        return gap > 1.1 && gap < PAVEMENT_WIDTH + 0.1;
      });
      const solid = solidsOn(ground);
      return isOnPavement && !solids.some((other) => touches(solid, other)) && stairs.every((other) => !touches(solid, { ...solid, corners: cornersOf({ ...other, depth: other.depth + 1.6 }) })) && pillars.every((p) => besides(ground, p) > 1);
    };
    const find = (from: number, most: number, half: number): number | undefined => {
      for (let step = 0; step <= 10 * most; step++) for (const way of step === 0 ? [1] : [1, -1]) if (isFree(from + (way * step) / 10, half)) return from + (way * step) / 10;
      return undefined;
    };
    const shelter = find(0, MOST, HALF);
    // The sign is right in front of the shelter, or behind it.
    if (shelter !== undefined) return { ...stop, shelter, sign: [shelter + SIGN, shelter - SIGN].find((far) => isFree(far, 0.25)) ?? shelter + HALF - 0.1 };
    return { ...stop, sign: find(DOOR, SIGN_MOST, 0.25) ?? DOOR };
  });
}

/** The boxes of the sign and the shelter. */
export function thingsOf(stop: PlacedStop): Thing[] {
  const box = (far: number, back: number, width: number, depth: number, height: number, from: number, kind: Thing['kind']): Thing => ({ ...at(stop, far, back), angle: stop.angle, width, depth, height, from, kind });
  const sign = [box(stop.sign, POSTS, 0.1, 0.1, HIGH, 0, 'metal'), box(stop.sign, POSTS - 0.35, 0.08, 0.6, 0.55, HIGH - 0.55, 'sign')];
  const { shelter } = stop;
  if (shelter === undefined) return sign;
  const [front, back] = ROOF;
  return [
    ...sign,
    ...[-HALF + 0.1, HALF - 0.1].map((far) => box(shelter + far, POSTS, 0.12, 0.12, 2.35, 0, 'metal')),
    { ...box(shelter, (front + back) / 2, 2 * HALF + 0.2, back - front, 0.12, 2.35, 'metal'), isLarge: true },
    ...[0.55, 2.05].map((from) => box(shelter, POSTS + 0.02, 2 * HALF - 0.2, 0.05, from === 0.55 ? 0.6 : 0.14, from, 'metal')),
    box(shelter + BENCH_AT, BENCH, 2 * BENCH_HALF, 0.4, 0.07, 0.43, 'wood'),
    ...[-0.7, 0.7].map((far) => box(shelter + BENCH_AT + far, BENCH, 0.08, 0.35, 0.43, 0, 'metal')),
  ];
}

/** Where a click hits the stop: the sign, and the roof of the shelter. */
export function spotsOf(stop: PlacedStop): (Point & { readonly up: number; readonly radius: number })[] {
  const middle = (ROOF[0] + ROOF[1]) / 2;
  return [{ ...at(stop, stop.sign, POSTS), up: HIGH - 0.3, radius: 0.8 }, ...(stop.shelter === undefined ? [] : [{ ...at(stop, stop.shelter, middle), up: 2.4, radius: HALF }])];
}

/** The ground below the roof, for trees and hedges. */
export const shelterOf = (stop: PlacedStop): Rectangle => (stop.shelter === undefined ? groundOf(stop, stop.sign, 0.25) : groundOf(stop, stop.shelter, HALF));

/** Nobody goes further back than this, from the middle of the pavement, beside the bench, the posts and the sign. */
const FRONT = BENCH - 0.2;
/** Is something of the stop in the back row there? People who wait leave this place free. */
export const isTaken = ({ sign, shelter }: PlacedStop, far: number): boolean => Math.abs(far - sign) < 0.6 || (shelter !== undefined && Math.abs(far - shelter) < HALF + 0.5);
/** Does somebody there walk past the shelter or the sign? */
export const isBeside = ({ sign, shelter }: PlacedStop, far: number): boolean => (shelter !== undefined && Math.abs(far - shelter) < HALF + 0.8) || Math.abs(far - sign) < 0.8;
/** The line that nobody crosses there. Somebody with others beside them needs `room` for them. */
export const wallAt = (stop: PlacedStop, room: number): Point & { readonly away: number } => ({ ...at(stop, 0, FRONT - room), away: stop.angle + Math.PI / 2 });
/** Whoever waits in a crowd is not pushed over a line: those in the first row not into the free strip beside the road, those before the bench not into it, and the last ones not off the pavement. */
export function edgeFor(stop: PlacedStop, row: number, far: number): (Point & { readonly away: number }) | undefined {
  if (row === 0) return { ...at(stop, 0, -BODY / 2), away: stop.angle - Math.PI / 2 };
  return isTaken(stop, far) ? wallAt(stop, 0) : row === 2 ? wallAt(stop, FRONT - PAVEMENT_WIDTH / 2 - 0.3) : undefined;
}
