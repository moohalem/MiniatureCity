/**
 * Buses and trains on the road (PHASE_5_PLAN.md §5.1). Every trip starts on time. A bus in a world with streets drives like a car, from crossing to
 * crossing, and waits in the same lines as the cars. A train, and the bus of a world without streets, drives by the timetable.
 * Who is aboard is in `mobility.ts`.
 */
import { DAY, defineSchema, simTime, type SimTime, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import type { Drives, Moving } from './drive.js';
import type { Line } from './lines.js';
import { pointOnLine, type Point } from './route.js';

/**
 * One row for each vehicle on the road; a row is used again when the trip is over. `start` is the start of its trip, and `point` the last point that it reached,
 * a crossing or a stop. It leaves this point at `leaves`, and reaches the next one at `arrives`. While it stands at a stop, `arrives` is 0, and so is `leaves` until the
 * doors open. `late` is how late they opened the last time, in ms.
 */
export const VEHICLE = defineSchema({ name: 'vehicle', version: 1, columns: { line: 'u32', start: 'f64', point: 'u32', leaves: 'f64', arrives: 'f64', late: 'f64' } } as const);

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
}

const length = (a: Point, b: Point): number => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

export interface Vehicles {
  /** Schedules the first trip of each line. */
  init(): void;
  handle(event: VehicleEvent, target: number, arg: number): void;
  /** The first stop at which the vehicle has not opened its doors yet. */
  nextStop(vehicle: number): number;
  lineOf(vehicle: number): number;
  /** The vehicles on the road, by their row. */
  all(): number[];
  /** Where it is, for `placesOf` if it drives on streets. */
  picture(vehicle: number): Moving | Point;
}

export function createVehicles(
  world: WorldView,
  lines: readonly Line[],
  drives: Drives,
  table: Table<typeof VEHICLE, string>,
  now: () => SimTime,
  schedule: (at: SimTime, event: VehicleEvent, target: number, arg?: number) => void,
  /** From when on a vehicle that comes now can pass the crossing, as for a car. */
  pass: (crossing: number) => number,
  /** The doors open: people get off and on. */
  onStop: (vehicle: number, line: number, stop: number) => void,
): Vehicles {
  /** For each line, its stops and the crossings between them. */
  const stages = lines.map(({ kind, stops, dwell, timetable: { offsets } }, line): Stage[] => {
    const isDriven = kind === 'bus' && world.streetCount > 0;
    const stopAt = Array.from({ length: world.linePointCount(line) }, (): number | undefined => undefined);
    stops.forEach((_, stop) => (stopAt[world.stopAt(line, stop)] = stop));
    const points = stopAt
      .map((stop, at) => ({ at, stop, node: world.lineNode(line, at) }))
      .map((point) => ({ ...point, crossing: isDriven ? drives.crossingAt(point.node!) : undefined }))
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
    onStop(vehicle, line, stop);
    if (stop === lines[line]!.stops.length - 1) {
      let ended: ReturnType<typeof table.alloc> | undefined;
      table.forEachLive((row, handle) => {
        if (row === vehicle) ended = handle;
      });
      table.free(ended!);
      return;
    }
    const leaves = simTime(now() + lines[line]!.dwell);
    set(vehicle, 'leaves', leaves);
    schedule(leaves, 'leaves', vehicle);
  };
  const leave = (vehicle: number): void => {
    const { crossing, time } = stageOf(vehicle);
    const leaves = crossing === undefined ? now() : pass(crossing);
    const arrives = simTime(leaves + time);
    set(vehicle, 'leaves', leaves);
    set(vehicle, 'arrives', arrives);
    schedule(arrives, 'comes', vehicle);
  };
  const come = (vehicle: number): void => {
    set(vehicle, 'point', get(vehicle, 'point') + 1);
    const { stop } = stageOf(vehicle);
    if (stop === undefined) return leave(vehicle);
    set(vehicle, 'arrives', 0);
    set(vehicle, 'leaves', 0);
    // Early: whoever is there by the timetable does not miss it.
    if (now() < due(vehicle, stop)) schedule(simTime(due(vehicle, stop)), 'opens', vehicle);
    else open(vehicle);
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
      const later = stages[get(vehicle, 'line')]!.slice(get(vehicle, 'point')).filter(({ stop }) => stop !== undefined);
      const isBefore = stageOf(vehicle).stop !== undefined && get(vehicle, 'arrives') === 0 && get(vehicle, 'leaves') === 0;
      return (isBefore || stageOf(vehicle).stop === undefined ? later[0] : later[1])!.stop!;
    },
    lineOf: (vehicle) => get(vehicle, 'line'),
    all: () => {
      const rows: number[] = [];
      table.view().forEachLive((row) => rows.push(row));
      return rows;
    },
    picture: (vehicle) => {
      const [line, from] = [get(vehicle, 'line'), stageOf(vehicle)];
      const here = { x: world.lineX(line, from.at), y: world.lineY(line, from.at) };
      const [leaves, arrives] = [get(vehicle, 'leaves'), get(vehicle, 'arrives')];
      if (arrives === 0) return here;
      const to = stageOf(vehicle, 1);
      if (now() < leaves) {
        const before = get(vehicle, 'point') === 0 ? undefined : stageOf(vehicle, -1);
        return before === undefined ? here : { waitsOn: drives.streetTo(before.node!, from.node!), since: leaves };
      }
      const part = (now() - leaves) / (arrives - leaves);
      if (from.node !== undefined && to.node !== undefined && lines[line]!.kind === 'bus' && world.streetCount > 0) {
        // At a stop, a bus goes past the cars that wait.
        return { way: drives.along(from.node, to.node), part, joinsLine: to.crossing !== undefined && to.stop === undefined };
      }
      const points = Array.from({ length: to.at - from.at + 1 }, (_, i) => ({ x: world.lineX(line, from.at + i), y: world.lineY(line, from.at + i) }));
      return pointOnLine(points, part * points.slice(1).reduce((sum, p, i) => sum + length(points[i]!, p), 0));
    },
  };
}
