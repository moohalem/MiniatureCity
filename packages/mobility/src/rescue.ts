/**
 * The vehicles of the rescue station (PHASE_7_PLAN.md §5.4). One drives to each building that an event closes, stands there until the event is over, and drives back.
 * It uses the streets and the speed of the cars, but it waits at no crossing. So it is known from the beginning when it is where.
 */
import type { CityEventsPorts } from '@cityscape/cityevents/ports';
import { defineSchema, simTime, type Duration, type SimTime, type Table } from '@cityscape/kernel';
import type { Drives } from './drive.js';
import { timed, type MovingState } from './moves.js';
import { atTime } from './pavement.js';
import type { Traffic } from './traffic.js';

/**
 * One row for each vehicle on its way. `building` is where it is needed. It is there from `comes` to `leaves`. `fromNode` is the last crossing or entrance that it reached, from
 * `cameFrom`. It leaves it at `start`, and is at `toNode` at `end`.
 */
export const RESCUE = defineSchema({ name: 'rescue', version: 1, columns: { building: 'u32', comes: 'f64', leaves: 'f64', cameFrom: 'u32', fromNode: 'u32', toNode: 'u32', start: 'f64', end: 'f64' } } as const);

export interface Rescue {
  /** An event needs a vehicle in this building, at `latest` or earlier. Later, it does not come. */
  send(event: number, building: number, latest: number): void;
  /** The vehicle in this row has reached its next point. */
  comes(vehicle: number): void;
  /** What each of them does now. */
  states(): MovingState[];
  all(): { readonly building: number; readonly x: number; readonly y: number; readonly isThere: boolean }[];
}

export function createRescue(
  station: number,
  gate: (facility: number) => number,
  table: Table<typeof RESCUE, string>,
  drives: Drives,
  traffic: Traffic,
  /** From the alarm until it drives off. */
  getIn: Duration,
  now: () => SimTime,
  schedule: (at: SimTime, vehicle: number) => void,
  request: CityEventsPorts['request'],
  tell: (states: readonly MovingState[]) => void,
): Rescue {
  type Column = keyof (typeof RESCUE)['columns'];
  const get = (vehicle: number, column: Column): number => table.view().col(column).get(vehicle);
  const set = (vehicle: number, column: Column, value: number): void => void (table.col(column)[vehicle] = value);
  const home = gate(station);
  const isBack = (vehicle: number): boolean => now() >= get(vehicle, 'leaves');
  const thing = (vehicle: number) => ({ kind: 'rescue', id: get(vehicle, 'comes') * 100 + vehicle }) as const;
  const lineOf = (vehicle: number): number[] => timed(traffic.way(get(vehicle, 'cameFrom'), get(vehicle, 'fromNode'), get(vehicle, 'toNode')), get(vehicle, 'start'), get(vehicle, 'end'));
  /** From its last point to the next one on the way to `goal`. */
  const drive = (vehicle: number, goal: number, start: number): void => {
    const [from, node] = [get(vehicle, 'cameFrom'), get(vehicle, 'fromNode')];
    // Such a long vehicle does not turn round on a street. It drives on, and round the block.
    const { node: to, time } = from === node ? drives.next(node, goal) : drives.onward(from, node, goal);
    set(vehicle, 'toNode', to);
    set(vehicle, 'start', start);
    set(vehicle, 'end', start + time);
    schedule(simTime(start + time), vehicle);
    tell([stateOf(vehicle)]);
  };
  /** A piece of its way, and until when it stands at the end of it. */
  const stateOf = (vehicle: number): MovingState => {
    const [start, to, leaves, line] = [get(vehicle, 'start'), get(vehicle, 'toNode'), get(vehicle, 'leaves'), lineOf(vehicle)];
    const stands = start < leaves ? (to === gate(get(vehicle, 'building')) ? leaves : 0) : to === home ? line.at(-1)! + 1000 : 0;
    if (stands > 0) line.push(...line.slice(-3, -1), stands);
    return { ...thing(vehicle), from: start, does: 'moves', line };
  };

  return {
    send: (event, building, latest) => {
      const comes = now() + getIn + drives.time(home, gate(building));
      if (comes > latest) return;
      const vehicle = table.index(table.alloc());
      set(vehicle, 'building', building);
      set(vehicle, 'comes', comes);
      set(vehicle, 'leaves', request.vehicleComes(event, comes));
      set(vehicle, 'cameFrom', home);
      set(vehicle, 'fromNode', home);
      drive(vehicle, gate(building), now() + getIn);
    },
    comes: (vehicle) => {
      const [from, node] = [get(vehicle, 'fromNode'), get(vehicle, 'toNode')];
      const goal = isBack(vehicle) ? home : gate(get(vehicle, 'building'));
      if (node !== goal) {
        set(vehicle, 'cameFrom', from);
        set(vehicle, 'fromNode', node);
        drive(vehicle, goal, now());
      } else if (node === home && isBack(vehicle)) {
        tell([{ ...thing(vehicle), from: now(), does: 'ends', facility: station }]);
        let ended: ReturnType<typeof table.alloc> | undefined;
        table.forEachLive((row, handle) => {
          if (row === vehicle) ended = handle;
        });
        table.free(ended!);
      } else {
        // It stands in front of the building until the event is over.
        set(vehicle, 'cameFrom', from);
        set(vehicle, 'fromNode', node);
        drive(vehicle, home, get(vehicle, 'leaves'));
      }
    },
    states: () => {
      const out: MovingState[] = [];
      table.view().forEachLive((vehicle) => {
        const [state, line] = [stateOf(vehicle), lineOf(vehicle)];
        // It stands in front of the building now, beside the street on which it goes on.
        if (now() < state.from && now() >= get(vehicle, 'comes')) out.push({ ...thing(vehicle), from: now(), does: 'moves', line: [...line.slice(0, 2), now(), ...line] });
        else out.push(state);
      });
      return out;
    },
    all: () => {
      const out: ReturnType<Rescue['all']> = [];
      table.view().forEachLive((vehicle) => out.push({ building: get(vehicle, 'building'), ...atTime(lineOf(vehicle), now()), isThere: now() >= get(vehicle, 'comes') && now() < get(vehicle, 'leaves') }));
      return out;
    },
  };
}
