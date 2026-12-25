/** What other domains may use of `mobility`: its ports and its messages (ARCHITECTURE.md §5 rule 2). */
import type { EntryResult } from '@cityscape/facilities/ports';
import type { Duration } from '@cityscape/kernel';

/** Facilities are world indexes. A traveller is a citizen's row index, as in `facilities`. */
export type MobilityPorts = {
  read: {
    /** How long the walk between two facilities takes, in ms. 0 from a place to itself. */
    walkTime(from: number, to: number): Duration;
    /**
     * The ways to `to` from where the traveller is now, in ms. `bus` is the best ride, from now to the
     * entrance, with walking and waiting; it is missing if no bus comes any more today. It can be slower
     * than walking, and a full bus makes it longer. `drive` is the walk to their car, getting in, the way on empty streets,
     * and parking; it is missing without a car, and if it stands at `to`. Throws where `start` would.
     */
    options(traveller: number, to: number): { readonly walk: Duration; readonly bus?: Duration; readonly drive?: Duration };
    /** How long a drive between two facilities takes for a car that stands at the first one, on empty streets, in ms, with getting in and parking. 0 from a place to itself. */
    driveTime(from: number, to: number): Duration;
    /** The facility where their car stands, or `'road'` from getting in until it is parked; `undefined` if they have none. */
    carOf(traveller: number): number | 'road' | undefined;
    /** Every car on the road, in metres, and the people in it, the driver first. `waits`: it stands at a crossing. */
    cars(): readonly { readonly x: number; readonly y: number; readonly waits: boolean; readonly people: readonly number[] }[];
    /** Where a traveller on a journey is now, in metres; `undefined` if they are on none. */
    positionOf(traveller: number): { readonly x: number; readonly y: number } | undefined;
    /** The facility at whose entrance the traveller has arrived, if they have not gone in. */
    standsAt(traveller: number): number | undefined;
    /** With whom they travel, if somebody took them along with `start`. Until they arrive. */
    leaderOf(traveller: number): number | undefined;
    /** Every bus on the road, in metres, and the travellers aboard. `trip` is its number of the day. */
    buses(): readonly { readonly trip: number; readonly x: number; readonly y: number; readonly riders: readonly number[] }[];
  };
  request: {
    /**
     * Sets off from where the traveller is: the facility they are in, the entrance they stand at, or the
     * stop where they wait. Throws for `'bus'` if there is no ride, and for `'drive'` if `options` has none. A driver walks to
     * their car first, if it stands elsewhere.
     *
     * The companions come along: they are in the same place, or stand in front of it. Until they arrive, they are always
     * where the traveller is, also in the car, and get into a bus together or not at all. At a stop, those who wait with the traveller go on
     * with them, and nobody can join.
     */
    start(traveller: number, to: number, by: 'walk' | 'bus' | 'drive', companions?: readonly number[]): void;
    /** Gives somebody without a car one that stands at the facility. For the start of a run; throws in a world without streets. */
    giveCar(traveller: number, facility: number): void;
    /** Goes in where the traveller has arrived, with companions who stand there too: everybody or nobody. Unless admitted, they stay at the entrance. */
    enter(traveller: number, activity: string, companions?: readonly number[]): EntryResult;
  };
};

export type MobilityMessages = {
  /**
   * The traveller stands at an entrance of the facility. They go in with `enter`, or set off again. Companions hear it
   * one after the other, and whoever took them along comes last.
   */
  journeyArrived: { readonly traveller: number; readonly facility: number };
  /**
   * The bus was full, and the traveller on the way to `facility` still waits at the stop. They keep their
   * place in the queue, or set off again with `start`. After the last bus of the day, they must set off.
   */
  boardingDenied: { readonly traveller: number; readonly facility: number };
};
