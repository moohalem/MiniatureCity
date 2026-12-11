/** Game calendar time. Pure data; advanced only by the fixed-step simulation. */
import type { ScheduleDay } from './Calendar';

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
export type DayType = 'weekday' | 'weekend';

/**
 * Immutable, authoritative view of the simulation game clock and calendar.
 * Subsystems consume this read-only view instead of maintaining independent day counters.
 */
export interface ClockView {
  /** Absolute game hours since day 0, 00:00. */
  readonly absHour: number;
  /** Hour of the current day in [0, 24). */
  readonly hour: number;
  /** 0-based simulation day number. */
  readonly day: number;
  /** Day of week: 0 = Monday … 6 = Sunday. */
  readonly dayOfWeek: number;
  /** Active schedule day kind: weekday, weekend, or holiday. */
  readonly dayKind: ScheduleDay;
  /** Current game seconds per simulated second. */
  readonly timeScale: number;
}

/** Optional lifecycle hook for simulation subsystems that reconcile state on clock jumps. */
export interface TimeJumpAware {
  onTimeJump(beforeAbsH: number, afterAbsH: number, clock: ClockView): void;
}

const DAY = 86400;

export class SimTime {
  /** Game seconds since day 0, 00:00. */
  seconds: number;
  /** Game seconds per simulated second. */
  timeScale: number;
  readonly startDayOfWeek: number;

  constructor(startHour: number, startDayOfWeek: number, timeScale: number) {
    this.seconds = startHour * 3600;
    this.startDayOfWeek = ((startDayOfWeek % 7) + 7) % 7;
    this.timeScale = timeScale;
  }

  /** Advance by a simulated interval (seconds of simulation, not game time). */
  advance(simDt: number): void {
    this.seconds += simDt * this.timeScale;
  }

  get day(): number {
    return Math.floor(this.seconds / DAY);
  }

  /** Hour of day in [0, 24). */
  get hour(): number {
    return (((this.seconds % DAY) + DAY) % DAY) / 3600;
  }

  get dayOfWeek(): number {
    return (this.startDayOfWeek + this.day) % 7;
  }

  get dayName(): string {
    return DAY_NAMES[this.dayOfWeek] ?? 'Monday';
  }

  get dayType(): DayType {
    return this.dayOfWeek >= 5 ? 'weekend' : 'weekday';
  }

  /** Jump to an hour of the current day (or the next day if `forwardOnly` and it is earlier). */
  setHour(hour: number, forwardOnly = false): void {
    const h = ((hour % 24) + 24) % 24;
    let s = this.day * DAY + h * 3600;
    if (forwardOnly && s < this.seconds) s += DAY;
    this.seconds = s;
  }

  /** Jump to an absolute game hour since day 0, 00:00 (clamped to ≥ 0). */
  setAbsHour(absHour: number): void {
    if (!Number.isFinite(absHour)) return;
    this.seconds = Math.max(0, absHour * 3600);
  }

  /** "HH:MM" for a given hour value (defaults to now). */
  format(hour = this.hour): string {
    const total = Math.floor(hour * 60) % (24 * 60);
    const hh = Math.floor(total / 60);
    const mm = total % 60;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  static periodName(hour: number): string {
    if (hour < 5) return 'Night';
    if (hour < 7) return 'Dawn';
    if (hour < 11) return 'Morning';
    if (hour < 14) return 'Midday';
    if (hour < 17.5) return 'Afternoon';
    if (hour < 20.5) return 'Evening';
    return 'Night';
  }
}
