/** What people do in their free time (PHASE_3_PLAN.md §5.4): the `leisure` section of the `core` data pack, and the time of an outing. */
import { DAY, HOUR, MINUTE, type DayKind } from '@cityscape/kernel';
import { z } from 'zod';
import { msOfDay, time } from './day.js';

const HALF_HOUR = 30 * MINUTE;
/** An outing starts on a half hour from the first time to the second. Times compare as text. */
const halfHour = time.refine((t) => /[03]0$/.test(t), 'must be on a half hour');
const starts = z.tuple([halfHour, halfHour]).refine(([first, last]) => first <= last, 'the last start is before the first');
const byDayKind = <S extends z.ZodType>(schema: S) => z.strictObject({ weekday: schema, weekend: schema });

export const leisureSchema = z.strictObject({
  /** What an outing can be for. Each is an activity that visitors do somewhere. */
  activities: z.array(z.string()).min(1),
  /** The chance that somebody plans an outing for the day, in percent. */
  chance: byDayKind(z.int().min(0).max(100)),
  starts: byDayKind(starts),
  /** On days off, the chance that somebody asks the family and not friends, in percent. */
  family: z.int().min(0).max(100),
  /** Of those who plan an outing, so many of 100 choose an event in the city if there is one. */
  event: byDayKind(z.int().min(0).max(100)),
  /** The chance that a friend says yes, in percent. */
  friend: z.int().min(0).max(100),
  /** How long an outing lasts. Not less than people may set off late. */
  minutes: z.int().min(30),
});
export type Leisure = z.output<typeof leisureSchema>;

/** When an outing on `day` starts, by `random` in [0, 1), in ms since the start of the run. */
export function outingStart(leisure: Leisure, day: number, dayKind: DayKind, random: number): number {
  const [first, last] = leisure.starts[dayKind].map(msOfDay) as [number, number];
  return day * DAY + first + Math.floor(random * ((last - first) / HALF_HOUR + 1)) * HALF_HOUR;
}

/** Is somebody with work or school from `from` to `to` free for the outing, and for an hour before and after it? */
export const isFree = (start: number, end: number, from: number, to: number): boolean => to <= start - HOUR || from >= end + HOUR;
