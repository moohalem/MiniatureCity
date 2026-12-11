/**
 * Pure, static deterministic daily schedule tables indexed by
 * (CitizenArchetype, ShiftKind, ScheduleDay).
 *
 * - Zero rendering, wall-clock, or mutable global RNG dependencies.
 * - Explicitly distinguishes mandatory schedule blocks from discretionary
 *   public-activity availability windows (`publicActivityEligible`).
 * - Supports weekday, weekend, holiday, standard/early/late/night shifts,
 *   per-citizen `scheduleOffsetH` staggering, and overnight wrap windows.
 */
import type { ScheduleDay } from '../Calendar';
import type { CitizenActivity, CitizenArchetype, ScheduleBlock, ShiftKind } from './CitizenTypes';

function blk(
  id: number,
  startH: number,
  endH: number,
  activity: CitizenActivity,
  fallback: CitizenActivity,
  mandatory: boolean,
  publicActivityEligible: boolean,
  minDurationH: number,
  maxDurationH: number,
): ScheduleBlock {
  return Object.freeze({
    id,
    startH,
    endH,
    activity,
    fallback,
    mandatory,
    publicActivityEligible,
    minDurationH,
    maxDurationH,
  });
}

// ------------------------------------------------------------------ reusable schedule profiles

const OFFICE_WEEKDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 7.2, 'sleep', 'rest_home', true, false, 1.0, 7.0),
  blk(1, 7.2, 12.0, 'work', 'rest_home', true, false, 1.0, 4.5),
  blk(2, 12.0, 13.5, 'eat', 'park_visit', false, true, 0.4, 1.1),
  blk(3, 13.5, 17.3, 'work', 'rest_home', true, false, 1.0, 3.8),
  blk(4, 17.3, 20.0, 'shop', 'park_visit', false, true, 0.45, 1.4),
  blk(5, 20.0, 22.3, 'rest_home', 'sleep', false, true, 0.5, 2.0),
  blk(6, 22.3, 24.0, 'sleep', 'rest_home', true, false, 1.0, 7.0),
]);

const ADULT_WEEKEND_HOLIDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 8.5, 'sleep', 'rest_home', true, false, 1.0, 8.0),
  blk(1, 8.5, 10.5, 'rest_home', 'park_visit', false, true, 0.5, 1.5),
  blk(2, 10.5, 13.8, 'shop', 'park_visit', false, true, 0.5, 1.5),
  blk(3, 13.8, 17.8, 'park_visit', 'socialize', false, true, 0.55, 1.8),
  blk(4, 17.8, 20.5, 'eat', 'socialize', false, true, 0.5, 1.4),
  blk(5, 20.5, 22.5, 'rest_home', 'sleep', false, true, 0.5, 1.8),
  blk(6, 22.5, 24.0, 'sleep', 'rest_home', true, false, 1.0, 8.0),
]);

const SERVICE_EARLY_WORK: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 6.5, 'sleep', 'rest_home', true, false, 1.0, 6.5),
  blk(1, 6.5, 7.5, 'rest_home', 'sleep', false, false, 0.4, 0.9),
  blk(2, 7.5, 12.2, 'work', 'rest_home', true, false, 1.0, 4.5),
  blk(3, 12.2, 13.2, 'eat', 'park_visit', false, true, 0.35, 0.8),
  blk(4, 13.2, 15.8, 'work', 'rest_home', true, false, 0.8, 2.5),
  blk(5, 15.8, 19.5, 'park_visit', 'shop', false, true, 0.5, 1.6),
  blk(6, 19.5, 22.0, 'rest_home', 'sleep', false, true, 0.5, 2.0),
  blk(7, 22.0, 24.0, 'sleep', 'rest_home', true, false, 1.0, 6.5),
]);

const SERVICE_LATE_WORK: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 8.0, 'sleep', 'rest_home', true, false, 1.0, 8.0),
  blk(1, 8.0, 11.6, 'shop', 'park_visit', false, true, 0.5, 1.6),
  blk(2, 11.6, 16.0, 'work', 'rest_home', true, false, 1.0, 4.2),
  blk(3, 16.0, 16.8, 'eat', 'rest_outdoor', false, true, 0.35, 0.7),
  blk(4, 16.8, 20.2, 'work', 'rest_home', true, false, 1.0, 3.2),
  blk(5, 20.2, 22.3, 'eat', 'rest_home', false, true, 0.45, 1.2),
  blk(6, 22.3, 24.0, 'sleep', 'rest_home', true, false, 1.0, 7.5),
]);

const INDUSTRIAL_EARLY_WEEKDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 5.8, 'sleep', 'rest_home', true, false, 1.0, 6.0),
  blk(1, 5.8, 11.5, 'work', 'rest_home', true, false, 1.5, 5.2),
  blk(2, 11.5, 12.5, 'eat', 'rest_outdoor', false, true, 0.4, 0.85),
  blk(3, 12.5, 14.8, 'work', 'rest_home', true, false, 0.8, 2.2),
  blk(4, 14.8, 18.8, 'park_visit', 'shop', false, true, 0.5, 1.8),
  blk(5, 18.8, 21.5, 'rest_home', 'sleep', false, true, 0.5, 2.2),
  blk(6, 21.5, 24.0, 'sleep', 'rest_home', true, false, 1.0, 6.5),
]);

const INDUSTRIAL_STD_WEEKDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 7.0, 'sleep', 'rest_home', true, false, 1.0, 7.0),
  blk(1, 7.0, 12.0, 'work', 'rest_home', true, false, 1.5, 4.8),
  blk(2, 12.0, 13.0, 'eat', 'park_visit', false, true, 0.4, 0.85),
  blk(3, 13.0, 16.5, 'work', 'rest_home', true, false, 1.0, 3.3),
  blk(4, 16.5, 20.0, 'shop', 'socialize', false, true, 0.5, 1.6),
  blk(5, 20.0, 22.2, 'rest_home', 'sleep', false, true, 0.5, 2.0),
  blk(6, 22.2, 24.0, 'sleep', 'rest_home', true, false, 1.0, 7.0),
]);

/** Night-shift workers (hospital, police, fire, 24/7 industrial): work 21:00–05:15, sleep 06:00–13:30. */
const NIGHT_SHIFT_SCHEDULE: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 5.2, 'work', 'rest_home', true, false, 1.0, 5.0),
  blk(1, 5.2, 6.2, 'return_home', 'sleep', true, false, 0.3, 0.8),
  blk(2, 6.2, 13.8, 'sleep', 'rest_home', true, false, 2.0, 7.5),
  blk(3, 13.8, 16.8, 'shop', 'park_visit', false, true, 0.5, 1.6),
  blk(4, 16.8, 19.8, 'eat', 'socialize', false, true, 0.5, 1.5),
  blk(5, 19.8, 20.8, 'rest_home', 'rest_home', false, false, 0.4, 0.9),
  blk(6, 20.8, 24.0, 'work', 'rest_home', true, false, 1.0, 3.2),
]);

const STUDENT_WEEKDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 7.2, 'sleep', 'rest_home', true, false, 1.0, 7.0),
  blk(1, 7.2, 14.8, 'study', 'rest_home', true, false, 1.5, 6.8),
  blk(2, 14.8, 17.8, 'park_visit', 'socialize', false, true, 0.5, 1.6),
  blk(3, 17.8, 21.5, 'rest_home', 'sleep', false, true, 0.5, 2.5),
  blk(4, 21.5, 24.0, 'sleep', 'rest_home', true, false, 1.0, 7.5),
]);

const STUDENT_WEEKEND_HOLIDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 9.0, 'sleep', 'rest_home', true, false, 1.0, 8.5),
  blk(1, 9.0, 12.5, 'park_visit', 'socialize', false, true, 0.6, 1.8),
  blk(2, 12.5, 14.5, 'eat', 'shop', false, true, 0.45, 1.2),
  blk(3, 14.5, 18.2, 'socialize', 'park_visit', false, true, 0.6, 1.8),
  blk(4, 18.2, 22.0, 'rest_home', 'sleep', false, true, 0.5, 2.5),
  blk(5, 22.0, 24.0, 'sleep', 'rest_home', true, false, 1.0, 8.5),
]);

const RETIREE_DAILY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 7.6, 'sleep', 'rest_home', true, false, 1.0, 7.5),
  blk(1, 7.6, 8.8, 'rest_home', 'walk_stroll', false, true, 0.4, 1.0),
  blk(2, 8.8, 11.6, 'park_visit', 'shop', false, true, 0.45, 1.3),
  blk(3, 11.6, 14.0, 'eat', 'rest_outdoor', false, true, 0.45, 1.2),
  blk(4, 14.0, 17.5, 'socialize', 'park_visit', false, true, 0.55, 1.6),
  blk(5, 17.5, 21.0, 'rest_home', 'sleep', false, true, 0.5, 2.5),
  blk(6, 21.0, 24.0, 'sleep', 'rest_home', true, false, 1.0, 8.0),
]);

const CHILD_WEEKDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 7.3, 'sleep', 'rest_home', true, false, 1.0, 7.5),
  blk(1, 7.3, 14.6, 'study', 'rest_home', true, false, 1.5, 6.5),
  blk(2, 14.6, 17.6, 'playground', 'park_visit', false, true, 0.5, 1.5),
  blk(3, 17.6, 20.5, 'rest_home', 'sleep', true, false, 0.5, 2.5),
  blk(4, 20.5, 24.0, 'sleep', 'rest_home', true, false, 1.0, 9.0),
]);

const CHILD_WEEKEND_HOLIDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 8.5, 'sleep', 'rest_home', true, false, 1.0, 8.5),
  blk(1, 8.5, 10.2, 'rest_home', 'playground', false, true, 0.5, 1.2),
  blk(2, 10.2, 13.5, 'playground', 'park_visit', false, true, 0.6, 1.7),
  blk(3, 13.5, 17.5, 'park_visit', 'playground', false, true, 0.6, 1.7),
  blk(4, 17.5, 20.5, 'rest_home', 'sleep', true, false, 0.5, 2.5),
  blk(5, 20.5, 24.0, 'sleep', 'rest_home', true, false, 1.0, 9.0),
]);

const SHOPPER_DAILY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 8.8, 'sleep', 'rest_home', true, false, 1.0, 8.5),
  blk(1, 8.8, 10.2, 'rest_home', 'shop', false, true, 0.4, 1.1),
  blk(2, 10.2, 13.5, 'shop', 'browse', false, true, 0.5, 1.5),
  blk(3, 13.5, 15.5, 'eat', 'park_visit', false, true, 0.45, 1.2),
  blk(4, 15.5, 19.5, 'shop', 'socialize', false, true, 0.5, 1.6),
  blk(5, 19.5, 21.8, 'rest_home', 'sleep', false, true, 0.5, 1.8),
  blk(6, 21.8, 24.0, 'sleep', 'rest_home', true, false, 1.0, 8.5),
]);

const TOURIST_DAILY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 8.8, 'sleep', 'rest_home', true, false, 1.0, 8.5),
  blk(1, 8.8, 12.0, 'park_visit', 'visit', false, true, 0.45, 1.2),
  blk(2, 12.0, 14.5, 'eat', 'socialize', false, true, 0.45, 1.2),
  blk(3, 14.5, 18.0, 'visit', 'shop', false, true, 0.45, 1.3),
  blk(4, 18.0, 21.2, 'eat', 'visit', false, true, 0.45, 1.3),
  blk(5, 21.2, 24.0, 'sleep', 'rest_home', true, false, 1.0, 8.5),
]);

const DELIVERY_WORKER_WORKDAY: readonly ScheduleBlock[] = Object.freeze([
  blk(0, 0.0, 6.2, 'sleep', 'rest_home', true, false, 1.0, 6.0),
  blk(1, 6.2, 11.5, 'deliver', 'work', true, false, 1.0, 4.8),
  blk(2, 11.5, 13.0, 'eat', 'rest_outdoor', false, true, 0.4, 1.0),
  blk(3, 13.0, 17.0, 'deliver', 'work', true, false, 1.0, 3.8),
  blk(4, 17.0, 20.2, 'park_visit', 'shop', false, true, 0.5, 1.5),
  blk(5, 20.2, 22.0, 'rest_home', 'sleep', false, true, 0.5, 1.5),
  blk(6, 22.0, 24.0, 'sleep', 'rest_home', true, false, 1.0, 6.5),
]);

// ------------------------------------------------------------------ lookup API

/**
 * Return the pure static schedule table for `(archetype, shift, dayKind)`.
 * Zero allocations; every returned array is frozen.
 */
export function getScheduleTemplate(
  archetype: CitizenArchetype,
  shift: ShiftKind,
  dayKind: ScheduleDay,
): readonly ScheduleBlock[] {
  if (shift === 'night') return NIGHT_SHIFT_SCHEDULE;

  switch (archetype) {
    case 'resident_office':
      return dayKind === 'weekday' ? OFFICE_WEEKDAY : ADULT_WEEKEND_HOLIDAY;
    case 'resident_service':
      if (dayKind === 'holiday') return ADULT_WEEKEND_HOLIDAY;
      if (dayKind === 'weekend') {
        return shift === 'late' ? SERVICE_LATE_WORK : ADULT_WEEKEND_HOLIDAY;
      }
      return shift === 'late' ? SERVICE_LATE_WORK : SERVICE_EARLY_WORK;
    case 'resident_industrial':
      if (dayKind !== 'weekday') return ADULT_WEEKEND_HOLIDAY;
      return shift === 'early' ? INDUSTRIAL_EARLY_WEEKDAY : INDUSTRIAL_STD_WEEKDAY;
    case 'student':
      return dayKind === 'weekday' ? STUDENT_WEEKDAY : STUDENT_WEEKEND_HOLIDAY;
    case 'retiree':
      return RETIREE_DAILY;
    case 'child':
      return dayKind === 'weekday' ? CHILD_WEEKDAY : CHILD_WEEKEND_HOLIDAY;
    case 'shopper_visitor':
      return SHOPPER_DAILY;
    case 'tourist':
      return TOURIST_DAILY;
    case 'delivery_worker':
      return dayKind === 'holiday' ? ADULT_WEEKEND_HOLIDAY : DELIVERY_WORKER_WORKDAY;
  }
}

/** Normalize hour into `[0, 24)`. */
export function normalizeHour(h: number): number {
  return ((h % 24) + 24) % 24;
}

/** True when `hour` in `[0, 24)` lies inside `[block.startH, block.endH)` (handling overnight wrap). */
export function isHourInBlock(block: ScheduleBlock, hour: number): boolean {
  const h = normalizeHour(hour);
  if (block.startH <= block.endH) {
    return h >= block.startH && h < block.endH;
  }
  return h >= block.startH || h < block.endH;
}

/**
 * Resolve the active ScheduleBlock for a citizen at `hour` (applying per-citizen
 * `scheduleOffsetH` stagger cleanly without shifting clock boundaries into NaN).
 */
export function resolveScheduleBlock(
  archetype: CitizenArchetype,
  shift: ShiftKind,
  dayKind: ScheduleDay,
  hour: number,
  scheduleOffsetH = 0,
): ScheduleBlock {
  const blocks = getScheduleTemplate(archetype, shift, dayKind);
  const shiftedH = normalizeHour(hour - scheduleOffsetH);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i] as ScheduleBlock;
    if (isHourInBlock(b, shiftedH)) return b;
  }
  return blocks[0] as ScheduleBlock;
}

/** Remaining game hours until `block.endH` from staggered local hour `shiftedH`. */
export function remainingBlockHours(block: ScheduleBlock, hour: number, scheduleOffsetH = 0): number {
  const h = normalizeHour(hour - scheduleOffsetH);
  if (block.startH <= block.endH) {
    const rem = block.endH - h;
    return rem > 0 ? rem : 0;
  }
  if (h >= block.startH) return 24 - h + block.endH;
  const rem = block.endH - h;
  return rem > 0 ? rem : 0;
}
