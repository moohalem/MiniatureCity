/**
 * What the 3D view hears about everybody and everything outside of the buildings (PHASE_6_PLAN.md §4.2): the states of the last ten minutes.
 * They are not part of the state of the simulation. A run that nobody watches does not write them down.
 */
import { MINUTE } from '@cityscape/kernel';

/** `id` is the citizen, or the driver of the car. `rescue` is a fire engine, with a new one for each way. For a bus or a train it is `start * lines + line`, with the start of its trip and the number of all lines, so every trip has a new one. */
export type MovingThing = { readonly kind: 'person' | 'car' | 'bus' | 'train' | 'rescue'; readonly id: number };

/** It holds from `from` until the next state of the same thing. One with the same `from` replaces the earlier one. */
export type MovingState = MovingThing & {
  readonly from: number;
  /** Of a person: they have an umbrella, or whoever leads them has one. It is open while it rains. */
  readonly umbrella?: true;
  /** Of a bus: it has a problem. Its trip ends at the next stop, and it stands there until it is gone. */
  readonly broken?: true;
} & (
    /**
     * x, y, time, and again: a straight line at an even speed between two points. Two times at one place: it stands there. Two places at one time: it already comes from there. At the end of the line, it waits for its next state.
     * Cars and buses follow the middle of the street. In which lane they are, and where beside the street they stand, is up to the view.
     */
    | { readonly does: 'moves'; readonly line: readonly number[] }
    /** At a stop of a line, or in front of a door, alone or in a queue. */
    | { readonly does: 'waits'; readonly x: number; readonly y: number; readonly at: { readonly line: number; readonly stop: number } | { readonly facility: number } }
    /** Sits in a car, a bus or a train, or walks and waits beside somebody. */
    | { readonly does: 'comes along'; readonly with: MovingThing }
    /** A person has gone in, a car is parked, or the trip of a bus or a train has ended. */
    | { readonly does: 'ends'; readonly facility?: number }
  );

export type Moves = {
  readonly now: number;
  readonly raining: boolean;
  /** True: this is everybody and everything that is outside and not parked. False: these are the states that became known since the last answer. */
  readonly complete: boolean;
  readonly states: readonly MovingState[];
};

const KEEPS = 10 * MINUTE;

export interface Diary {
  /** Does somebody watch? Otherwise there is nothing to write down. */
  isOpen(): boolean;
  write(states: readonly MovingState[]): void;
  /** The states that became known since `since`. `undefined` if it does not know all of them. From now on, somebody watches. */
  since(since: number): MovingState[] | undefined;
}

export function createDiary(now: () => number): Diary {
  let pages: { readonly at: number; readonly state: MovingState }[] = [];
  /** The pages before this one are too old. */
  let first = 0;
  let [asked, completeFrom] = [-Infinity, Infinity];
  const isOpen = (): boolean => now() - asked <= KEEPS;
  return {
    isOpen,
    write: (states) => {
      const at = now();
      for (const state of states) pages.push({ at, state });
      while (pages[first]!.at < at - KEEPS) first++;
      if (first > 1000 && first > pages.length / 2) {
        pages = pages.slice(first);
        first = 0;
      }
    },
    since: (since) => {
      const wasOpen = isOpen();
      asked = now();
      if (!wasOpen) {
        [pages, first, completeFrom] = [[], 0, asked];
        return undefined;
      }
      completeFrom = Math.max(completeFrom, now() - KEEPS);
      if (since === 0 || since < completeFrom || since > now()) return undefined;
      // Those of the same moment again, because more of them can have followed the last answer.
      let begin = pages.length;
      while (begin > first && pages[begin - 1]!.at >= since) begin--;
      return pages.slice(begin).map(({ state }) => state);
    },
  };
}

/** The points of a way at an even speed, with their times: x, y, time, and again. */
export function timed(points: readonly { readonly x: number; readonly y: number }[], from: number, to: number): number[] {
  const far = [0];
  for (let i = 1; i < points.length; i++) {
    const [dx, dy] = [points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y];
    far.push(far[i - 1]! + Math.sqrt(dx * dx + dy * dy));
  }
  const length = far.at(-1)!;
  return points.flatMap(({ x, y }, i) => [x, y, length === 0 ? (i === 0 ? from : to) : from + ((to - from) * far[i]!) / length]);
}
