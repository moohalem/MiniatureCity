/** What other domains may use of `facilities`: its ports and its message (ARCHITECTURE.md §5 rule 2). */
import type { CapacityRole } from '@cityscape/world';

/**
 * - `notEligible`: the place does not offer this activity.
 * - `closed`: it does, but not now. Staff may go in from 30 minutes before the hours begin, and then open the place.
 * - `full`: it is open, but has no room left for the activity's role.
 */
export type EntryResult = 'admitted' | 'closed' | 'full' | 'notEligible';

/** Facilities are world indexes. A traveller is a citizen's row index: citizens are never freed (ADR-033). */
export type FacilitiesPorts = {
  read: {
    isOpen(facility: number): boolean;
    occupancy(facility: number, role: CapacityRole): number;
    /** The facility the traveller is in, or `undefined` if they are in none. */
    placeOf(traveller: number): number | undefined;
    /** Facilities that offer `activity` to visitors, in index order, open or not. */
    placesFor(activity: string): readonly number[];
  };
  request: {
    /** Throws if the traveller is already inside a facility. */
    requestEntry(traveller: number, facility: number, activity: string): EntryResult;
    /** Throws if the traveller is inside no facility. */
    leave(traveller: number): void;
  };
};

export type FacilitiesMessages = {
  /** An open place closed, by its hours or by command. Whoever is inside must leave at once. */
  facilityClosed: { readonly facility: number };
};
