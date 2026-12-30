/**
 * Buses and trains on the road (PHASE_5_PLAN.md §5.1). Every trip starts on time. A bus in a world with streets drives like a car, from crossing to
 * crossing, and waits in the same lines as the cars. It passes a crossing first, and then stops behind it, in a bay beside the road. A train, and the bus of a world without streets, drives by the timetable.
 * Who is aboard is in `mobility.ts`.
 */
import { DAY, defineSchema, simTime, type SimTime, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import type { Drives } from './drive.js';
import { armTo, besideStop, type Junction } from './junctions.js';
import { nodeAfter, type Line } from './lines.js';
import { timed } from './moves.js';
import { pointOnLine, type Point } from './route.js';
import { lineLength, type Moving, type Traffic } from './traffic.js';

/**
 * One row for each vehicle on the road; a row is used again when the trip is over. `start` is the start of its trip, and `point` the last point that it reached,
 * a crossing or a stop. It passes the crossing or leaves the stop at `leaves`, and reaches the next one at `arrives`. With a stop at this point, `opened` is 0 until the doors
 * open there, at `arrives`, and 1 from then on. While they are open, `arrives` is 0. `late` is how late they opened the last time, in ms.
 * `broken` is 0, or until when a vehicle stands at the stop where its trip ends too early. This is known when it comes to that stop.
 */
export const VEHICLE = defineSchema({ name: 'vehicle', version: 3, columns: { line: 'u32', start: 'f64', point: 'u32', leaves: 'f64', arrives: 'f64', late: 'f64', opened: 'u8', broken: 'f64' } } as const);

/** What a vehicle does next. `start`: the trip `arg` of the day starts on the line `target`. For all others, `target` is the vehicle. */
export type VehicleEvent = 'start' | 'comes' | 'opens' | 'leaves';

interface Stage {
  /** The place among the points of the line. */
  readonly at: number;
  readonly node: number | undefined;
  readonly crossing: number | undefined;
  readonly stop: number | undefined;
  /** How long the way to the next one takes, without waiting. */
  readonly time: number;
  /** At a stop behind a crossing: how long the way over the crossing takes, where the bus stands, the same place in the middle of the street, and the nodes on the way there. */
  readonly bay?: { readonly time: number; readonly stands: Point; readonly onStreet: Point; readonly through: readonly Point[] };
}

export interface Vehicles {
  /** Schedules the first trip of each line. */
  init(): void;
  handle(event: VehicleEvent, target: number, arg: number): void;
  /** The first stop at which the vehicle has not opened its doors yet, or infinity if it stops nowhere any more. */
  nextStop(vehicle: number): number;
  lineOf(vehicle: number): number;
  isBroken(vehicle: number): boolean;
  /** The vehicles on the road, by their row. */
  all(): number[];
  /** Where it is, for `placesOf` if it drives on streets. */
  picture(vehicle: number): Moving | Point;
  /** What it does, for `city.moves`: since when, and the points of its way in the middle of the street with their times. `waitsAt`: until then, it waits at the end of this way. */
  move(vehicle: number): { readonly from: number; readonly line: readonly number[]; readonly waitsAt?: readonly Point[] };
}

export function createVehicles(
  world: WorldView,
  lines: readonly Line[],
  drives: Drives,
  table: Table<typeof VEHICLE, string>,
  now: () => SimTime,
  schedule: (at: SimTime, event: VehicleEvent, target: number, arg?: number) => void,
  /** Only in a world with streets. */
  streets: { readonly traffic: Traffic; readonly junctions: readonly Junction[]; readonly speed: { readonly mainStreet: number; readonly otherStreets: number } } | undefined,
  /** The doors open: people get off and on. */
  onStop: (vehicle: number, line: number, stop: number) => void,
  /** Until when does a vehicle that opens its doors at this stop at the time `opens` stand there, because it breaks down? `undefined`: it does not. */
  breaksDown: (line: number, stop: number, opens: number) => SimTime | undefined,
  /** It does something else now, or its trip has ended. */
  onChange: (vehicle: number, ended: boolean) => void,
): Vehicles {
  /** For each line, its stops and the crossings between them. */
  const stages = lines.map(({ kind, stops, dwell, timetable: { offsets } }, line): Stage[] => {
    const isDriven = kind === 'bus' && streets !== undefined;
    /** Where it stops behind the crossing at this point of the line. */
    const bayAt = (at: number, node: number): Stage['bay'] => {
      const { arms } = streets!.junctions[node]!;
      const arm = arms[armTo({ arms }, nodeAfter(world, line, at))]!;
      const time = Math.ceil(((arm.stopLine + arm.bay) * 3600) / streets!.speed[arm.main ? 'mainStreet' : 'otherStreets']);
      return { time, stands: besideStop(arm, 1 - arm.kerb), onStreet: arm.stand.place, through: arm.stand.through };
    };
    const stopAt = Array.from({ length: world.linePointCount(line) }, (): number | undefined => undefined);
    stops.forEach((_, stop) => (stopAt[world.stopAt(line, stop)] = stop));
    const points = stopAt
      .map((stop, at) => ({ at, stop, node: world.lineNode(line, at) }))
      .map((point) => ({ ...point, crossing: isDriven ? drives.crossingAt(point.node!) : undefined }))
      .map((point) => (point.stop !== undefined && point.crossing !== undefined ? { ...point, bay: bayAt(point.at, point.node!)! } : point))
      .filter(({ at, stop, crossing }) => at >= world.stopAt(line, 0) && at <= world.stopAt(line, stops.length - 1) && (stop !== undefined || crossing !== undefined));
    return points.map((point, i) => {
      const next = points[i + 1];
      if (next === undefined) return { ...point, time: 0 };
      return { ...point, time: isDriven ? drives.direct(point.node!, next.node!) : offsets[next.stop!]! - offsets[point.stop!]! - dwell };
    });
  });
  const get = (vehicle: number, column: keyof (typeof VEHICLE)['columns']): number => table.view().col(column).get(vehicle);
  const set = (vehicle: number, column: keyof (typeof VEHICLE)['columns'], value: number): void => void (table.col(column)[vehicle] = value);
  const stageOf = (vehicle: number, more = 0): Stage => stages[get(vehicle, 'line')]![get(vehicle, 'point') + more]!;
  const due = (vehicle: number, stop: number): number => get(vehicle, 'start') + lines[get(vehicle, 'line')]!.timetable.offsets[stop]!;

  const start = (line: number, trip: number): void => {
    const { timetable } = lines[line]!;
    const next = timetable.following(Math.floor(now() / DAY), trip);
    schedule(simTime(timetable.timeAt(next.day, next.trip, 0)), 'start', line, next.trip);
    const vehicle = table.index(table.alloc());
    set(vehicle, 'line', line);
    set(vehicle, 'start', now());
    open(vehicle);
  };
  const open = (vehicle: number): void => {
    const line = get(vehicle, 'line');
    const stop = stageOf(vehicle).stop!;
    set(vehicle, 'late', now() - due(vehicle, stop));
    set(vehicle, 'opened', 1);
    set(vehicle, 'arrives', 0);
    onStop(vehicle, line, stop);
    if (stop === lines[line]!.stops.length - 1) return end(vehicle);
    const leaves = simTime(Math.max(get(vehicle, 'broken'), now() + lines[line]!.dwell));
    set(vehicle, 'leaves', leaves);
    onChange(vehicle, false);
    schedule(leaves, 'leaves', vehicle);
  };
  const end = (vehicle: number): void => {
    let ended: ReturnType<typeof table.alloc> | undefined;
    table.forEachLive((row, handle) => {
      if (row === vehicle) ended = handle;
    });
    onChange(vehicle, true);
    table.free(ended!);
  };
  const isBroken = (vehicle: number): boolean => get(vehicle, 'broken') > 0;
  const leave = (vehicle: number): void => {
    if (isBroken(vehicle)) return end(vehicle);
    const { stop, time, bay } = stageOf(vehicle);
    const leaves = stop === undefined ? passes(vehicle) : now();
    const arrives = simTime(leaves + Math.max(1, time - (bay?.time ?? 0)));
    set(vehicle, 'leaves', leaves);
    set(vehicle, 'arrives', arrives);
    onChange(vehicle, false);
    schedule(arrives, 'comes', vehicle);
  };
  /** When a bus that has come to a crossing passes it. */
  const passes = (vehicle: number): number => {
    const { at, node } = stageOf(vehicle);
    return streets!.traffic.pass(stageOf(vehicle, -1).node!, node!, nodeAfter(world, get(vehicle, 'line'), at), now());
  };
  const come = (vehicle: number): void => {
    set(vehicle, 'point', get(vehicle, 'point') + 1);
    const { stop, crossing, bay } = stageOf(vehicle);
    set(vehicle, 'opened', 0);
    if (stop === undefined) return leave(vehicle);
    const leaves = crossing === undefined ? now() : passes(vehicle);
    // Early: whoever is there by the timetable does not miss it.
    const opens = Math.max(leaves + (bay?.time ?? 0), due(vehicle, stop));
    set(vehicle, 'leaves', leaves);
    set(vehicle, 'arrives', opens);
    set(vehicle, 'broken', breaksDown(get(vehicle, 'line'), stop, opens) ?? 0);
    if (now() < opens) {
      onChange(vehicle, false);
      schedule(simTime(opens), 'opens', vehicle);
    } else open(vehicle);
  };

  /** The way from the last point to the next one, of a bus in the middle of the street. */
  const wayOn = (vehicle: number): readonly Point[] => {
    const [line, from, to] = [get(vehicle, 'line'), stageOf(vehicle), stageOf(vehicle, 1)];
    if (from.crossing === undefined) return Array.from({ length: to.at - from.at + 1 }, (_, i) => ({ x: world.lineX(line, from.at + i), y: world.lineY(line, from.at + i) }));
    const before = get(vehicle, 'point') === 0 ? undefined : stageOf(vehicle, -1).node!;
    const way = streets!.traffic.way(before ?? from.node!, from.node!, to.node!);
    // From its stop, it drives on from there.
    if (from.bay === undefined) return way;
    const { onStreet } = from.bay;
    const [dx, dy] = [onStreet.x - world.nodeX(from.node!), onStreet.y - world.nodeY(from.node!)];
    // Not back to a door between the crossing and the stop.
    const rest = way.slice(before === undefined ? 1 : 2);
    return [onStreet, ...rest.slice(rest.findIndex(({ x, y }) => (x - onStreet.x) * dx + (y - onStreet.y) * dy > 0))];
  };

  return {
    init: () => lines.forEach(({ timetable }, line) => schedule(simTime(timetable.timeAt(0, 0, 0)), 'start', line, 0)),
    handle: (event, target, arg) => {
      if (event === 'start') start(target, arg);
      else if (event === 'comes') come(target);
      else if (event === 'opens') open(target);
      else leave(target);
    },
    nextStop: (vehicle) => {
      if (isBroken(vehicle) && get(vehicle, 'opened') === 1) return Infinity;
      const later = stages[get(vehicle, 'line')]!.slice(get(vehicle, 'point')).filter(({ stop }) => stop !== undefined);
      return (get(vehicle, 'opened') === 0 ? later[0] : later[1])!.stop!;
    },
    lineOf: (vehicle) => get(vehicle, 'line'),
    isBroken,
    all: () => {
      const rows: number[] = [];
      table.view().forEachLive((row) => rows.push(row));
      return rows;
    },
    picture: (vehicle) => {
      const [line, from] = [get(vehicle, 'line'), stageOf(vehicle)];
      const here = from.bay?.stands ?? { x: world.lineX(line, from.at), y: world.lineY(line, from.at) };
      const [leaves, arrives, opened] = [get(vehicle, 'leaves'), get(vehicle, 'arrives'), get(vehicle, 'opened') === 1];
      if (arrives === 0) return here;
      const before = get(vehicle, 'point') === 0 ? undefined : stageOf(vehicle, -1).node!;
      if (from.crossing !== undefined && !opened && now() < leaves) return { waitsIn: streets!.traffic.lineAt(before!, from.node!), since: leaves };
      if (from.stop !== undefined && !opened) {
        if (from.bay === undefined || now() >= leaves + from.bay.time) return here;
        return { way: [...streets!.traffic.way(before!, from.node!, from.node!), ...from.bay.through, from.bay.onStreet], part: (now() - leaves) / from.bay.time };
      }
      const [way, part] = [wayOn(vehicle), (now() - leaves) / (arrives - leaves)];
      if (from.crossing !== undefined) return { way, part, joins: streets!.traffic.lineAt(from.node!, stageOf(vehicle, 1).node!), at: arrives };
      return pointOnLine(way, part * lineLength(way));
    },
    move: (vehicle) => {
      const [line, { at, node, stop, crossing, bay }] = [get(vehicle, 'line'), stageOf(vehicle)];
      const [leaves, arrives, opened] = [get(vehicle, 'leaves'), get(vehicle, 'arrives'), get(vehicle, 'opened') === 1];
      const { dwell } = lines[line]!;
      const here = bay?.onStreet ?? { x: world.lineX(line, at), y: world.lineY(line, at) };
      /** Where it came from, so that everybody knows in which direction it stands. */
      const point = (i: number): Point => ({ x: world.lineX(line, i), y: world.lineY(line, i) });
      const behind = (): Point => {
        if (bay !== undefined) return point(at);
        if (at > 0) return point(at - 1);
        const after = point(1);
        return { x: 2 * here.x - after.x, y: 2 * here.y - after.y };
      };
      const stand = (from: number, to: number): number[] => [behind(), ...(bay?.through ?? [])].flatMap(({ x, y }) => [x, y, from]).concat(timed([here, here], from, to));
      if (arrives === 0) {
        const since = due(vehicle, stop!) + get(vehicle, 'late');
        return { from: since, line: stand(since, leaves) };
      }
      const before = opened || crossing === undefined ? undefined : stageOf(vehicle, -1).node!;
      const waits = before !== undefined && now() < leaves ? { waitsAt: streets!.traffic.lineAt(before, node!).way } : {};
      if (stop === undefined || opened) return { from: leaves, line: timed(wayOn(vehicle), leaves, arrives), ...waits };
      // Then it stands there with open doors.
      const stands = leaves + (bay?.time ?? 0);
      const closes = Math.max(get(vehicle, 'broken'), arrives + dwell);
      return { from: leaves, line: bay === undefined ? stand(stands, closes) : [...timed([...streets!.traffic.way(before!, node!, node!), ...bay.through, here], leaves, stands), here.x, here.y, closes], ...waits };
    },
  };
}
