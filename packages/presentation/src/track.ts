/** The track of the train, on pillars above the houses, and its stations (PHASE_6_PLAN.md §5.3). Pure functions. */
import { along, besides, cornersOf, distanceTo, lengthOf, nearby, reaches, type Point, type Rectangle, type Strip } from './geometry.js';
import type { CityPlan, House, Parking, Thing } from './types.js';

/** From the ground to the rails, in metres. */
export const TRACK_HEIGHT = 9;
/** Half of the width of the track, and of what stays free around it. */
const [HALF, ROOM] = [1.9, 3];
const PILLAR_GAP = 22;
/** From the edge of the pavement at a car park to the street, and how wide the way in is, in metres. */
const [WAY_IN, LANE_WIDTH] = [6, 5.4];
const [PLATFORM_LENGTH, PLATFORM_WIDTH, PLATFORM_HEIGHT] = [62, 2.6, 1];
/** Each step of the stairs is so long. */
const STEP = 0.6;
/** A house under the track has at most this many floors, and a flat roof. */
const LOW = 2;

/** The lines of a plan go there and back, and the track is there once. */
const trackOf = ({ lines }: Pick<CityPlan, 'lines'>): Pick<CityPlan['lines'][number], 'path' | 'stops'>[] => lines.filter(({ kind }) => kind === 'train').map(({ path, stops }) => ({ path: path.slice(0, Math.floor(path.length / 2) + 1), stops: stops.filter((a, i) => stops.findIndex((b) => a.x === b.x && a.y === b.y) === i) }));
const stripsOf = (path: readonly Point[]): Strip[] => path.slice(1).map((b, i) => ({ a: path[i]!, b, reach: ROOM }));

/** Houses under the track stay lower. */
export function belowTrack(houses: readonly House[], plan: Pick<CityPlan, 'lines'>): House[] {
  const strips = trackOf(plan).flatMap(({ path }) => stripsOf(path));
  return houses.map((house) => (strips.some((strip) => reaches(strip, cornersOf(house))) ? { ...house, floors: Math.min(LOW, house.floors), pitched: false } : house));
}

/** Is a point so near to the track that a tree would grow into it? */
export const isAtTrack = (plan: Pick<CityPlan, 'lines'>): ((p: Point) => boolean) => {
  const strips = trackOf(plan).flatMap(({ path }) => stripsOf(path));
  return (p) => strips.some((strip) => distanceTo(strip, p) < ROOM + 2);
};

export function buildTrack(plan: Pick<CityPlan, 'lines' | 'streets'>, roads: readonly Strip[], houses: readonly House[], parking: Parking): Thing[] {
  const things: Thing[] = [];
  const add = (rectangle: Rectangle, from: number, height: number, kind: Thing['kind'] = 'stone'): void => void things.push({ ...rectangle, from, height, kind, isLarge: true });
  const roadsNear = nearby(roads, ({ a, b }) => [a, b], 25);
  const crossings = plan.streets.flatMap(({ path }) => [path[0]!, path.at(-1)!]);
  const crossingsNear = nearby(crossings, (p) => [p], 15);
  // Also none in a car park, or in the way into it.
  const waysIn = parking.flatMap((places): Rectangle[] => {
    const lane = places[0]?.lane;
    if (lane === undefined) return [];
    const [c, s, last] = [Math.cos(lane.angle), Math.sin(lane.angle), places.at(-1)!];
    const long = (last.x - lane.x) * c + (last.y - lane.y) * s;
    const middle = (long - WAY_IN) / 2;
    return [{ x: lane.x + c * middle, y: lane.y + s * middle, angle: lane.angle, width: long + WAY_IN, depth: LANE_WIDTH }];
  });
  const housesNear = nearby<Rectangle>([...houses.filter(({ floors, spaces }) => floors > 0 || spaces !== undefined), ...waysIn], cornersOf, 25);
  for (const { path, stops } of trackOf(plan)) {
    const length = lengthOf(path);
    for (const [i, b] of path.slice(1).entries()) {
      const a = path[i]!;
      const [long, angle] = [Math.hypot(b.x - a.x, b.y - a.y), Math.atan2(b.y - a.y, b.x - a.x)];
      const [x, y] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      add({ x, y, angle, width: long + 0.6, depth: 2 * HALF }, TRACK_HEIGHT - 0.9, 0.7);
      for (const side of [-1, 1]) {
        const beside = (far: number): Point => ({ x: x - Math.sin(angle) * far * side, y: y + Math.cos(angle) * far * side });
        add({ ...beside(0.75), angle, width: long, depth: 0.12 }, TRACK_HEIGHT - 0.2, 0.2, 'metal');
        add({ ...beside(HALF), angle, width: long + 0.6, depth: 0.2 }, TRACK_HEIGHT - 0.9, 1.1);
      }
    }
    // Pillars stand in no house and in no lane. Where the track is above a street, they stand in its middle.
    const isFree = (p: Point): boolean =>
      housesNear(p).every((house) => besides(house, p) > 0.8) &&
      roadsNear(p).every((road) => distanceTo(road, p) > road.reach + 0.8 || (distanceTo(road, p) < 0.1 && crossingsNear(p).every((at) => Math.hypot(p.x - at.x, p.y - at.y) > 14)));
    let last = -Infinity;
    for (let far = 1; far < length; far++) {
      const at = along(path, far);
      if (far - last < PILLAR_GAP || !isFree(at)) continue;
      last = far;
      add({ ...at, width: 0.9, depth: 0.9 }, 0, TRACK_HEIGHT - 1.4);
      add({ ...at, width: 1.2, depth: 3.4 }, TRACK_HEIGHT - 1.7, 0.8);
    }
    // At both ends, the train stops with its middle at the stop, so the track goes on a little.
    for (const [end, way] of [[0, -1], [length, 1]] as const) {
      const at = along(path, end);
      const far = (way * PLATFORM_LENGTH) / 4;
      add({ x: at.x + Math.cos(at.angle) * far, y: at.y + Math.sin(at.angle) * far, angle: at.angle, width: PLATFORM_LENGTH / 2, depth: 2 * HALF }, TRACK_HEIGHT - 0.9, 0.7);
    }
    for (const stop of stops) station(stop, along(path, nearestOn(path, stop)).angle);
  }

  function station(stop: Point, angle: number): void {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    /** From the stop along the track and to its left. */
    const place = (far: number, left: number, width: number, depth: number): Rectangle => ({ x: stop.x + c * far - s * left, y: stop.y + s * far + c * left, angle, width, depth });
    const top = TRACK_HEIGHT + PLATFORM_HEIGHT;
    const beside = HALF + PLATFORM_WIDTH / 2 - 0.25;
    for (const side of [-1, 1]) {
      add(place(0, side * beside, PLATFORM_LENGTH, PLATFORM_WIDTH), top - 0.5, 0.5);
      // A roof over the middle of the platform.
      add(place(0, side * beside, 26, PLATFORM_WIDTH + 0.4), top + 2.9, 0.16, 'metal');
      for (const far of [-11, 0, 11]) add(place(far, side * (beside + 0.9), 0.14, 0.14), top, 2.9, 'metal');
    }
    const steps = Math.round(top / 0.4);
    const run = steps * STEP;
    const isFree = (stairs: Rectangle): boolean => samples(stairs).every((p) => roadsNear(p).every((road) => distanceTo(road, p) > road.reach) && housesNear(p).every((house) => besides(house, p) > 0));
    /** The place with the shortest way from the stop: at which end of the platform, on which side, and how far from the track. */
    const places = [-1, 1].flatMap((end) => [-1, 1].flatMap((side) => [5.4, 7.8, 8.8, 11].flatMap((left) => [12, 18, 24, 30].map((far) => ({ end, side, left, far })))));
    const found = places.sort((a, b) => a.far + a.left - b.far - b.left).find(({ end, side, left, far }) => isFree(place(end * (far - run / 2), side * left, run, 2)) || isFree(place(end * (far + run / 2), side * left, run, 2)));
    if (found === undefined) return;
    const { end, side, left, far } = found;
    // Down towards the stop, or away from it.
    const way = isFree(place(end * (far - run / 2), side * left, run, 2)) ? -end : end;
    for (let i = 0; i < steps; i++) add(place(end * far + way * (i + 0.5) * STEP, side * left, STEP, 2), top - (i + 1.6) * (top / steps), 0.6 * (top / steps) + 0.15);
    const inner = HALF + PLATFORM_WIDTH - 0.4;
    add(place(end * far - way * 1, side * ((inner + left + 1) / 2), 2, left + 1 - inner), top - 0.4, 0.4);
    add(place(end * far - way * 1, side * left, 0.5, 0.5), 0, top - 0.4);
  }
  return things;
}

/** The corners of the stairs, and points along their middle. */
const samples = (stairs: Rectangle): Point[] => {
  const [c, s] = [Math.cos(stairs.angle), Math.sin(stairs.angle)];
  return [...cornersOf(stairs), ...Array.from({ length: Math.ceil(stairs.width) + 1 }, (_, i) => i - stairs.width / 2).map((far) => ({ x: stairs.x + c * far, y: stairs.y + s * far }))];
};

/** How far along a path the point next to `p` is. */
function nearestOn(path: readonly Point[], p: Point): number {
  let [start, best, found] = [0, Infinity, 0];
  for (const [i, b] of path.slice(1).entries()) {
    const a = path[i]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const far = Math.max(0, Math.min(length, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length));
    const off = Math.hypot(a.x + ((b.x - a.x) * far) / length - p.x, a.y + ((b.y - a.y) * far) / length - p.y);
    if (off < best) [best, found] = [off, start + far];
    start += length;
  }
  return found;
}
