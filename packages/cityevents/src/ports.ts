/** What other domains may use of `cityevents`: its ports (ARCHITECTURE.md §5 rule 2). */
import type { SimTime } from '@cityscape/kernel';
import type { Effect } from './event-types.js';

export type { Effect };

/** One event. `at` is a stop of a line. It can begin later today. */
export interface CityEvent {
  readonly type: string;
  readonly at: { readonly line: number; readonly stop: number };
  readonly begins: number;
  /** When the vehicle is there that the event is about, if it is known. */
  readonly comes?: number;
  readonly ends: number;
}

export type CityEventsPorts = {
  read: {
    /**
     * The event with this effect at a stop that still waits for its vehicle, if one that comes at the time `comes` can be it. After its time limit an event
     * is over, so a vehicle that comes too late for the whole of it is not.
     */
    waitingAt(effect: Effect, line: number, stop: number, comes: number): number | undefined;
    /** All events of today, and those of yesterday that are not forgotten yet, in the order in which they begin. */
    list(): readonly CityEvent[];
  };
  request: {
    /** The vehicle for which the event waits is there at the time `comes`. Returns when the event ends. */
    vehicleComes(event: number, comes: number): SimTime;
  };
};
