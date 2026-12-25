/**
 * Game time (SIMULATION_DESIGN.md §2.1, ADR-005, ADR-007).
 *
 * There is exactly one time: integer milliseconds of game time since the run epoch (day 0, 00:00).
 * Integers avoid floating drift over months; 2^53 ms is about 285,000 years.
 */
import { KernelError, requireRange } from './errors.js';

export type SimTime = number & { readonly __brand: 'SimTime' };
export type Duration = number & { readonly __brand: 'Duration' };

/** Micro step: 100 ms of game time (10 Hz). */
export const TICK = 100 as Duration;
export const MINUTE = 60_000 as Duration;
export const HOUR = 3_600_000 as Duration;
export const DAY = 86_400_000 as Duration;
export const WEEK_DAYS = 7;

/** The run epoch. */
export const EPOCH = 0 as SimTime;

/** Brands a non-negative safe integer as `SimTime`; throws a `KernelError` otherwise. */
export function simTime(ms: number): SimTime {
  requireRange(Number.isSafeInteger(ms) && ms >= 0, `SimTime must be a non-negative safe integer, got ${ms}`);
  return ms as SimTime;
}

/** Brands a non-negative safe integer as `Duration`; throws a `KernelError` otherwise. */
export function duration(ms: number): Duration {
  requireRange(Number.isSafeInteger(ms) && ms >= 0, `Duration must be a non-negative safe integer, got ${ms}`);
  return ms as Duration;
}

/** `t + d`, checked to stay a safe integer. */
export function addDuration(t: SimTime, d: Duration): SimTime {
  return simTime(t + d);
}

/** `later − earlier`; throws if `later < earlier`. */
export function elapsed(earlier: SimTime, later: SimTime): Duration {
  requireRange(later >= earlier, `elapsed: ${later} is before ${earlier}`);
  return (later - earlier) as Duration;
}

/** Smallest grid instant `k·TICK` strictly greater than `now` (SIMULATION_DESIGN.md §3.3). */
export function nextGrid(now: SimTime): SimTime {
  return simTime((Math.floor(now / TICK) + 1) * TICK);
}

/** True when `t` lies on the micro-step grid. */
export function isGridInstant(t: SimTime): boolean {
  return t % TICK === 0;
}

export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Monday
/** A holiday counts as `weekend`: people are off, and places have their weekend hours. */
export type DayKind = 'weekday' | 'weekend';
/** The calendar repeats after 52 whole weeks, so a holiday is on the same day of the week every year. */
export const YEAR_DAYS = 364;

/** Read-only, allocation-free view of the clock (SIMULATION_DESIGN.md §2.1). */
export interface ClockView {
  readonly now: SimTime;
  /** Micro steps executed so far (telemetry only, not a time unit). */
  readonly microSteps: number;
  readonly day: number;
  readonly timeOfDay: Duration;
  readonly dayOfWeek: DayOfWeek;
  /** Of today. */
  readonly dayKind: DayKind;
  /** `day` counts from 0, the first day of the run. */
  dayKindOf(day: number): DayKind;
  isHoliday(day: number): boolean;
}

/**
 * The simulation clock. Owned and advanced by sim-host; everyone else receives it as a `ClockView`.
 * Time never moves backwards.
 */
export class SimClock implements ClockView {
  #now: SimTime;
  #microSteps = 0;
  #startDayOfWeek: DayOfWeek;
  #holidays: readonly number[];

  /** `holidays` are numbers of days in a year of `YEAR_DAYS`, counted from 0. They never change, so they are not saved. */
  constructor(start: SimTime = EPOCH, startDayOfWeek: DayOfWeek = 0, holidays: readonly number[] = []) {
    this.#now = simTime(start);
    this.#startDayOfWeek = startDayOfWeek;
    this.#holidays = holidays;
  }

  get now(): SimTime {
    return this.#now;
  }
  get microSteps(): number {
    return this.#microSteps;
  }
  get day(): number {
    return Math.floor(this.#now / DAY);
  }
  get timeOfDay(): Duration {
    return (this.#now % DAY) as Duration;
  }
  get dayOfWeek(): DayOfWeek {
    return ((this.#startDayOfWeek + this.day) % WEEK_DAYS) as DayOfWeek;
  }
  get dayKind(): DayKind {
    return this.dayKindOf(this.day);
  }
  dayKindOf(day: number): DayKind {
    // Someone may ask about the day before the run: -1.
    return this.isHoliday(day) || (this.#startDayOfWeek + day + WEEK_DAYS) % WEEK_DAYS >= 5 ? 'weekend' : 'weekday';
  }
  isHoliday(day: number): boolean {
    return this.#holidays.includes(day % YEAR_DAYS);
  }
  get startDayOfWeek(): DayOfWeek {
    return this.#startDayOfWeek;
  }

  /** Moves the clock to `t`. Throws a `KernelError` (`state`) if `t` is earlier than `now`. */
  advanceTo(t: SimTime): void {
    if (t < this.#now) throw new KernelError('state', `clock cannot move backwards from ${this.#now} to ${t}`);
    this.#now = simTime(t);
  }

  /** Counts one executed micro step (telemetry). */
  countMicroStep(): void {
    this.#microSteps += 1;
  }

  /** Restores state from a snapshot. */
  restore(now: SimTime, microSteps: number): void {
    requireRange(Number.isSafeInteger(microSteps) && microSteps >= 0, `invalid microSteps ${microSteps}`);
    this.#now = simTime(now);
    this.#microSteps = microSteps;
  }
}
