/**
 * Day kinds for schedules: weekdays, weekends and public holidays.
 *
 * Holidays are a pure function of the city seed and the day number: in about
 * one week in three, one weekday is a public holiday. A holiday runs on the
 * weekend timetable (no commute, later and flatter demand) and brings a
 * festival to the biggest park. The user can also declare any day a holiday.
 */
import { hashInt } from '../core/Random';

export type ScheduleDay = 'weekday' | 'weekend' | 'holiday';

const HOLIDAY_NAMES = ['Founders Day', 'Spring Holiday', 'Harbour Day', 'Lantern Day', 'Civic Day', 'Midsummer', 'Bridge Day', 'Harvest Day'];

/** Name of the public holiday on `day` (0-based day number, weekday 0 = Monday), or null. */
export function holidayOn(seed: number, day: number, dayOfWeek: number): string | null {
  if (dayOfWeek >= 5) return null;
  const week = Math.floor((day - dayOfWeek) / 7);
  const h = hashInt(seed ^ hashInt(week * 977 + 13));
  if (h % 3 !== 0) return null;
  if ((h >>> 8) % 5 !== dayOfWeek) return null;
  return HOLIDAY_NAMES[(h >>> 16) % HOLIDAY_NAMES.length] ?? 'Holiday';
}

export class Calendar {
  /** Days the user set: a holiday name, or null for "not a holiday" (overrides the seeded calendar). */
  private readonly declared = new Map<number, string | null>();

  constructor(public seed: number) {}

  holiday(day: number, dayOfWeek: number): string | null {
    const set = this.declared.get(day);
    return set !== undefined ? set : holidayOn(this.seed, day, dayOfWeek);
  }

  kind(day: number, dayOfWeek: number): ScheduleDay {
    if (this.holiday(day, dayOfWeek)) return 'holiday';
    return dayOfWeek >= 5 ? 'weekend' : 'weekday';
  }

  /** Declare a holiday on a day, or declare it an ordinary day (this also clears a seeded holiday). */
  declare(day: number, on: boolean, name = 'Town Holiday'): void {
    this.declared.set(day, on ? name : null);
  }

  /** Did the user declare this day a holiday? */
  isDeclared(day: number): boolean {
    return typeof this.declared.get(day) === 'string';
  }

  /** Carry the user's choices for days `from`..`to` over to another calendar. */
  copyChoices(to: Calendar, from: number, until: number): void {
    for (const [d, name] of this.declared) if (d >= from && d <= until) to.declared.set(d, name);
  }
}
