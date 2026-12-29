/** What other domains may use of `cityevents`: its ports (ARCHITECTURE.md §5 rule 2). */
import type { SimTime } from '@cityscape/kernel';
import type { Effect } from './event-types.js';

export type { Effect };

/** One event, at a stop of a line or in a building. It can begin later today. */
export interface CityEvent {
  readonly type: string;
  readonly at: { readonly line: number; readonly stop: number } | { readonly facility: number };
  readonly begins: number;
  /** When the vehicle is there that the event is about, if it is known. */
  readonly comes?: number;
  readonly ends: number;
}

/** Something later today to which everybody can go. Afterwards, people leave over `leaves` ms. */
export interface Invitation {
  readonly facility: number;
  readonly begins: number;
  readonly ends: number;
  readonly leaves: number;
}

export type CityEventsPorts = {
  read: {
    /**
     * The event with this effect at a stop that still waits for its vehicle, if one that comes at the time `comes` can be it. After its time limit an event
     * is over, so a vehicle that comes too late for the whole of it is not.
     */
    waitingAt(effect: Effect, line: number, stop: number, comes: number): number | undefined;
    /** Since when an event closes this building, if one does now. Of several, it is the first one that is not over. */
    closedSince(facility: number): number | undefined;
    /** What is still to come today, for whoever plans their day. */
    invitations(): readonly Invitation[];
    /** For how many visitors an event makes room in this building now, if one does. `isLeaving`: also after its end, while people leave. */
    roomIn(facility: number, isLeaving?: boolean): number | undefined;
    /** All events of today, and those of yesterday that are not forgotten yet, in the order in which they begin. */
    list(): readonly CityEvent[];
  };
  request: {
    /** The vehicle for which the event waits is there at the time `comes`. Returns when the event ends. */
    vehicleComes(event: number, comes: number): SimTime;
  };
};

export type CityEventsMessages = {
  /** An event closes a building from now on. If its vehicle can be there at `latest` or earlier, it comes. */
  buildingCloses: { readonly event: number; readonly facility: number; readonly latest: number };
  /** The last event that closed the building is over. */
  buildingOpens: { readonly facility: number };
  /** From now on, an event makes room for more visitors: `roomIn`. */
  moreRoom: { readonly facility: number };
};
