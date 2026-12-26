/** What others may ask `citizens` (ADR-032). Nobody can request anything from them. */
import type { Activity } from './day.js';
import type { LifeStage } from './households.js';

/** How a citizen is doing now. Facilities are world indexes. */
export type CitizenState = {
  readonly stage: LifeStage;
  /** `walk` during a whole journey, also while they drive, or wait for a bus or ride. */
  readonly activity: Activity;
  /** What they will do on arrival, or when it is their turn. Only during a journey and in a queue. */
  readonly goal?: Activity;
  /** In percent. 100 is full, and 0 is starving. */
  readonly hunger: number;
  readonly home: number;
  /** Where they work or study, if they do. */
  readonly duty?: number;
  readonly household: number;
  /** Meals that the household has in store. */
  readonly portions: number;
  /** The others of the household, and the friends. */
  readonly family: readonly number[];
  readonly friends: readonly number[];
  /** The outing that they have planned for today, until it is over. `with` is who else comes. Times are in ms since the start of the run. */
  readonly outing?: { readonly activity: Activity; readonly place: number; readonly start: number; readonly end: number; readonly with: readonly number[] };
};

export type CitizensPorts = {
  read: {
    /** Citizens are the row indexes below this. */
    count(): number;
    describe(citizen: number): CitizenState;
    isAwake(citizen: number): boolean;
    /** Is it a small child? */
    isChild(citizen: number): boolean;
  };
  request: Record<never, never>;
};
