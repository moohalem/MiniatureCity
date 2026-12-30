/** The track of the train, on pillars above the houses, and its stations (PHASE_6_PLAN.md §5.3). Pure functions. */
import { busesAt } from './bus-stop.js';
import { along, besides, cornersOf, distanceTo, lengthOf, nearby, reaches, type Point, type Rectangle, type Strip } from './geometry.js';
import { around, baysNear, bridgeOf, findStairs, HALF_LONG, pillarsOf, type Around } from './station.js';
import type { CityPlan, Design, House, Station, Thing } from './types.js';

/** From the ground to the rails, in metres. */
export const TRACK_HEIGHT = 9;
/** Half of the width of the track, and of what stays free around it. */
const [HALF, ROOM] = [1.9, 3];
const PILLAR_GAP = 22;
/** From the edge of the pavement at a car park to the street, and how wide the way in is, in metres. */
const [WAY_IN, LANE_WIDTH] = [6, 5.4];
/** A house stays so far away from the middle of the track at a station, because the platforms are there. */
const STATION_ROOM = 7.2;
/** A house under the track has at most this many floors, and a flat roof. */
const LOW = 2;

/** The lines of a plan go there and back, and the track is there once. */
const trackOf = ({ lines }: Pick<CityPlan, 'lines'>): Pick<CityPlan['lines'][number], 'path' | 'stops'>[] => lines.filter(({ kind }) => kind === 'train').map(({ path, stops }) => ({ path: path.slice(0, Math.floor(path.length / 2) + 1), stops: stops.filter((a, i) => stops.findIndex((b) => a.x === b.x && a.y === b.y) === i) }));
const stationsOf = ({ path, stops }: Pick<CityPlan['lines'][number], 'path' | 'stops'>): (Point & { readonly angle: number })[] => stops.map(({ x, y }) => ({ x, y, angle: along(path, nearestOn(path, { x, y })).angle }));
const stripsOf = (path: readonly Point[]): Strip[] => path.slice(1).map((b, i) => ({ a: path[i]!, b, reach: ROOM }));

/** Houses under the track and under the platforms stay lower. */
export function belowTrack(houses: readonly House[], plan: Pick<CityPlan, 'lines'>): House[] {
  const strips = trackOf(plan).flatMap((track) => [
    ...stripsOf(track.path),
    ...stationsOf(track).map(({ x, y, angle }) => {
      const [c, s] = [Math.cos(angle) * HALF_LONG, Math.sin(angle) * HALF_LONG];
      return { a: { x: x - c, y: y - s }, b: { x: x + c, y: y + s }, reach: STATION_ROOM };
    }),
  ]);
  return houses.map((house) => (strips.some((strip) => reaches(strip, cornersOf(house))) ? { ...house, floors: Math.min(LOW, house.floors), pitched: false } : house));
}

/** Is a point so near to the track that a tree would grow into it? */
export const isAtTrack = (plan: Pick<CityPlan, 'lines'>): ((p: Point) => boolean) => {
  const strips = trackOf(plan).flatMap(({ path }) => stripsOf(path));
  return (p) => strips.some((strip) => distanceTo(strip, p) < ROOM + 2);
};

export function buildTrack(plan: Pick<CityPlan, 'lines' | 'streets' | 'busStops'>, near: Around, design: Design): { readonly things: readonly Thing[]; readonly stations: readonly Station[] } {
  const { roads, houses, parking } = near;
  const things: Thing[] = [];
  const stations: Station[] = [];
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
  const housesNear = nearby<Rectangle>([...houses.filter(({ floors, spaces }) => floors > 0 || spaces !== undefined), ...waysIn, ...plan.busStops.map(busesAt)], cornersOf, 25);
  for (const track of trackOf(plan)) {
    const { path } = track;
    const here = stationsOf(track).map((place) => ({ ...place, pillars: [] as { u: number; v: number }[] }));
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
    // Pillars stand in no house, in no lane and in no waiting bus. Where the track is above a street, they stand in its middle.
    const isFree = (p: Point): boolean =>
      housesNear(p).every((house) => besides(house, p) > 0.8) &&
      roadsNear(p).every((road) => distanceTo(road, p) > road.reach + 0.8 || (distanceTo(road, p) < 0.1 && crossingsNear(p).every((at) => Math.hypot(p.x - at.x, p.y - at.y) > 14)));
    let last = -Infinity;
    for (let far = 1; far < length; far++) {
      const at = along(path, far);
      if (far - last < PILLAR_GAP || !isFree(at)) continue;
      last = far;
      const station = here.find(({ x, y }) => Math.hypot(x - at.x, y - at.y) < HALF_LONG);
      if (station !== undefined) {
        station.pillars.push({ u: (at.x - station.x) * Math.cos(station.angle) + (at.y - station.y) * Math.sin(station.angle), v: 0 });
        continue;
      }
      add({ ...at, width: 0.9, depth: 0.9 }, 0, TRACK_HEIGHT - 1.4);
      add({ ...at, width: 1.2, depth: 3.4 }, TRACK_HEIGHT - 1.7, 0.8);
    }
    // At both ends, the train stops with its middle at the stop, so the track goes on a little.
    for (const [end, way] of [[0, -1], [length, 1]] as const) {
      const at = along(path, end);
      const far = (way * HALF_LONG) / 2;
      add({ x: at.x + Math.cos(at.angle) * far, y: at.y + Math.sin(at.angle) * far, angle: at.angle, width: HALF_LONG, depth: 2 * HALF }, TRACK_HEIGHT - 0.9, 0.7);
    }
    for (const { pillars, ...place } of here) {
      const close = around(place, near);
      const beside = { ...close, bays: baysNear(place, plan, close.roads) };
      const stairs = findStairs({ ...place, design }, beside);
      const bridge = bridgeOf({ ...place, stairs }, beside);
      const station = { ...place, design, stairs, ...(bridge === undefined ? {} : { bridge }) };
      stations.push({ ...station, pillars: pillarsOf(station, pillars, beside) });
    }
  }
  return { things, stations };
}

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
