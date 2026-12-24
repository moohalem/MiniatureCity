/** What other domains may use of `mobility`: its ports and its message (ARCHITECTURE.md §5 rule 2). */
import type { EntryResult } from '@cityscape/facilities/ports';
import type { Duration } from '@cityscape/kernel';

/** Facilities are world indexes. A traveller is a citizen's row index, as in `facilities`. */
export type MobilityPorts = {
  read: {
    /** How long the walk between two facilities takes, in ms. 0 from a place to itself. */
    walkTime(from: number, to: number): Duration;
    /** Where a traveller on a journey is now, in metres; `undefined` if they are on none. */
    positionOf(traveller: number): { readonly x: number; readonly y: number } | undefined;
  };
  request: {
    /** Sets off from where the traveller is: the facility they are in, or the entrance they stand at. */
    start(traveller: number, to: number): void;
    /** Goes in where the traveller has arrived. Unless admitted, they stay at the entrance. */
    enter(traveller: number, activity: string): EntryResult;
  };
};

export type MobilityMessages = {
  /** The traveller stands at an entrance of the facility. They go in with `enter`, or set off again. */
  journeyArrived: { readonly traveller: number; readonly facility: number };
};
