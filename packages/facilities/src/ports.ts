/** What other domains may use of `facilities`: its ports and its messages (ARCHITECTURE.md §5 rule 2). */
import type { CapacityRole } from '@cityscape/world';

/**
 * - `notEligible`: the place does not offer this activity.
 * - `closed`: it does, but not now. Staff may go in from 30 minutes before the hours begin, and then open the place.
 * - `full`: it is open, but has no room left for the activity's role, or other visitors wait and it is not their turn.
 */
export type EntryResult = 'admitted' | 'closed' | 'full' | 'notEligible';

/** Facilities are world indexes. A traveller is a citizen's row index: citizens are never freed (ADR-033). */
export type FacilitiesPorts = {
  read: {
    isOpen(facility: number): boolean;
    occupancy(facility: number, role: CapacityRole): number;
    /** The facility the traveller is in, or `undefined` if they are in none. */
    placeOf(traveller: number): number | undefined;
    /** The full facility in whose queue the traveller waits, if any. */
    waitsAt(traveller: number): number | undefined;
    /** How many visitors wait in front of the facility. */
    waiting(facility: number): number;
    /** The first one in the queue, if they can go in now. */
    nextVisitor(facility: number): number | undefined;
    /** Is it a car park, do its cars stand beside it, or is it the rescue station? `undefined`: its cars look for a car park. */
    carsAt(facility: number): 'park' | 'own' | 'rescue' | undefined;
    /** Since when an event closes it, if one does now. Nobody can go in, and whoever is still inside is on the way out. */
    alarmSince(facility: number): number | undefined;
    /** Facilities that offer `activity` to visitors, in index order, open or not. */
    placesFor(activity: string): readonly number[];
  };
  request: {
    /** With companions, everybody goes in or nobody. Throws if one of them is already inside a facility. */
    requestEntry(traveller: number, facility: number, activity: string, companions?: readonly number[]): EntryResult;
    /** Throws if the traveller is inside no facility. */
    leave(traveller: number): void;
    /**
     * Joins the end of the queue in front of an open place that has no room for visitors. Entering ends it. Throws if the
     * traveller is inside a facility or waits already, or if a visitor could go in or never can.
     */
    joinQueue(traveller: number, facility: number): void;
    /** Goes away without having entered. Throws if the traveller does not wait. */
    leaveQueue(traveller: number): void;
  };
};

export type FacilitiesMessages = {
  /** An open place closed, by its hours or by command. Whoever is inside must leave at once, except a small child who waits for a parent, and whoever waits must leave the queue. */
  facilityClosed: { readonly facility: number };
  /**
   * An event closes the place, open or not. Whoever waits must leave the queue at once, and whoever is inside goes out soon: `alarmSince` says since when. It is no
   * `facilityClosed`, because work goes on after it.
   */
  facilityAlarm: { readonly facility: number };
  /**
   * There is room for people in the queue. In the same instant, each `nextVisitor` enters or leaves the queue, until there is none.
   * Nobody else can go in before that. It is one message for all of them, because many places can become free at once.
   */
  placeFree: { readonly facility: number };
};
