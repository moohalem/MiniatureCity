/** The best way by public transport, with one line or two (PHASE_5_PLAN.md §5.2, ADR-041). */
import { DAY, MINUTE, type Duration } from '@cityscape/kernel';
import type { Line } from './lines.js';
import { walkingTime, type Routes } from './route.js';

/** The longest walk from one line to another. */
const CHANGE = 4 * MINUTE;

/** The first ride of the best way. Whoever gets off looks for the best way again. */
export interface Way {
  readonly line: number;
  /** The stops where to get on and off. */
  readonly board: number;
  readonly alight: number;
  /** From now until the entrance, with all walking and waiting. */
  readonly time: Duration;
}

/** Somebody at a stop who got there with `first`, or on foot from the start, with all walking so far. */
interface Reached {
  readonly at: number;
  readonly walked: number;
  readonly first?: Omit<Way, 'time'>;
}

/**
 * The function looks for a way from any of `starts` to any of `ends` at `now`; `undefined` if no trip comes any more today. It knows
 * only the timetable. On each line, people take the first trip that they can reach, and get on where they walk least for it. The earliest arrival wins,
 * then the shorter walk, then one line instead of two, then the lower numbers. People want to be at the first stop `early` ms before the trip.
 * `stairs` says for each line how long it takes between the street and its stops, in ms.
 */
export function createWays(lines: readonly Line[], routes: Routes, expectedWalk: (metres: number) => Duration = walkingTime, early = 0, stairs: readonly number[] = lines.map(() => 0)): (starts: readonly number[], ends: readonly number[], now: number) => Way | undefined {
  const nodes = lines.flatMap((line) => line.stops).sort((a, b) => a - b).filter((node, i, all) => node !== all[i - 1]);
  /** For each stop of each line, the place of its node in `nodes`. */
  const places = lines.map((line) => line.stops.map((node) => nodes.indexOf(node)));
  /** For each stop of each line, the stops of other lines where people can come from, and how long they walk. Nobody gets off at the first stop, or on at the last. */
  const changes = lines.map((to, line) =>
    to.stops.map((node, stop) =>
      stop === to.stops.length - 1
        ? []
        : lines
            .flatMap((from, other) => (other === line ? [] : from.stops.map((n, s) => ({ line: other, stop: s, walk: expectedWalk(routes.length([n], [node])) }))))
            .filter((change) => change.stop > 0 && change.walk <= CHANGE)
            .map((change) => ({ ...change, walk: change.walk + stairs[change.line]! + stairs[line]! })),
    ),
  );

  return (starts, ends, now) => {
    const day = Math.floor(now / DAY);
    const toStop = nodes.map((node) => expectedWalk(routes.length(starts, [node])));
    const fromStop = nodes.map((node) => expectedWalk(routes.length([node], ends)));
    let best: (Omit<Way, 'time'> & { at: number; walked: number }) | undefined;
    /** Goes along a line. `readyAt` says who can be at a stop, and `visit` hears when and with whom the line reaches the later stops. */
    const follow = (line: number, readyAt: (stop: number) => Reached | undefined, visit: (stop: number, at: number, from: Reached, board: number) => void): void => {
      const { stops, timetable } = lines[line]!;
      let aboard: { trip: number; board: number; from: Reached } | undefined;
      for (let stop = 0; stop < stops.length; stop++) {
        if (aboard !== undefined) {
          const at = timetable.timeAt(day, aboard.trip, stop);
          visit(stop, at, aboard.from, aboard.board);
          const { first } = aboard.from;
          const onFoot = stairs[line]! + fromStop[places[line]![stop]!]!;
          const [end, walked] = [at + onFoot, aboard.from.walked + onFoot];
          if (best === undefined || end < best.at || (end === best.at && walked < best.walked)) best = { ...(first ?? { line, board: aboard.board, alight: stop }), at: end, walked };
        }
        const from = readyAt(stop);
        const trip = from && timetable.nextTrip(day, stop, from.at);
        if (from !== undefined && trip !== undefined && (aboard === undefined || trip < aboard.trip || (trip === aboard.trip && from.walked < aboard.from.walked))) aboard = { trip, board: stop, from };
      }
    };

    /** For each line and stop, who gets off there. */
    const reached = lines.map((line) => line.stops.map((): Reached | undefined => undefined));
    lines.forEach((_, line) => {
      const onFoot = (stop: number): Reached => {
        const walked = toStop[places[line]![stop]!]! + stairs[line]!;
        return { at: now + walked + early, walked };
      };
      follow(line, onFoot, (stop, at, { walked }, board) => (reached[line]![stop] = { at, walked, first: { line, board, alight: stop } }));
    });
    lines.forEach((_, line) => {
      const changed = (stop: number): Reached | undefined => {
        let earliest: Reached | undefined;
        for (const change of changes[line]![stop]!) {
          const from = reached[change.line]![change.stop];
          // Nothing is gained by a change after the time at which one line would be at the goal.
          if (from === undefined || from.at + change.walk >= best!.at) continue;
          const [at, walked] = [from.at + change.walk, from.walked + change.walk];
          if (earliest === undefined || at < earliest.at || (at === earliest.at && walked < earliest.walked)) earliest = { at, walked, first: from.first! };
        }
        return earliest;
      };
      follow(line, changed, () => undefined);
    });
    return best && { line: best.line, board: best.board, alight: best.alight, time: (best.at - now) as Duration };
  };
}
