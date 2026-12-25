/** Opening hours: their form in the data pack, and the questions the domain asks about them. */
import { DAY, HOUR, MINUTE, simTime, WEEK_DAYS, type DayKind, type SimTime } from '@cityscape/kernel';
import { z } from 'zod';

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time from "00:00" to "23:59"');
/** `[opens, closes]`, or `null` for a closed day. Closing at or before opening means the next day. */
const window = z
  .tuple([time, time])
  .refine(([opens, closes]) => opens !== closes, 'opens and closes at the same time; use "always" for a place that never closes')
  .nullable();

const windows = z.strictObject({ weekday: window, weekend: window }).superRefine(({ weekday, weekend }, ctx) => {
  if (weekday === null && weekend === null) ctx.addIssue({ code: 'custom', message: 'never opens' });
  // Friday night runs into Saturday, and Sunday night into Monday. Times compare as text.
  const check = (kind: 'weekday' | 'weekend', night: typeof weekday, next: typeof weekday): void => {
    if (night !== null && next !== null && night[1] < night[0] && night[1] >= next[0]) {
      ctx.addIssue({ code: 'custom', path: [kind, 1], message: `must close before the next day opens at ${next[0]}` });
    }
  };
  check('weekday', weekday, weekend);
  check('weekend', weekend, weekday);
});

export const hoursSchema = z.union([z.literal('always'), windows]);
export type Hours = z.output<typeof hoursSchema>;

const msOfDay = (hhmm: string): number => Number(hhmm.slice(0, 2)) * HOUR + Number(hhmm.slice(3)) * MINUTE;

/** What kind of day `day` is: the clock's `dayKindOf`. */
type Calendar = (day: number) => DayKind;

/** When a place with these hours opens and closes on `day`, if it does. */
function windowOf(hours: Exclude<Hours, 'always'>, day: number, dayKindOf: Calendar): { opens: number; closes: number } | undefined {
  const w = hours[dayKindOf(day)];
  if (w === null) return undefined;
  const opens = day * DAY + msOfDay(w[0]);
  const closes = day * DAY + msOfDay(w[1]);
  return { opens, closes: closes > opens ? closes : closes + DAY };
}

/** Is `t` within the hours? From the opening time up to, but not including, the closing time. */
export function isOpenAt(hours: Hours, t: SimTime, dayKindOf: Calendar): boolean {
  if (hours === 'always') return true;
  const today = Math.floor(t / DAY);
  // Yesterday's window may still be running.
  return [today - 1, today].some((day) => {
    const w = windowOf(hours, day, dayKindOf);
    return w !== undefined && w.opens <= t && t < w.closes;
  });
}

/** The first opening or closing after `t`; `undefined` for a place that is always open. */
export function nextChange(hours: Hours, t: SimTime, dayKindOf: Calendar): SimTime | undefined {
  if (hours === 'always') return undefined;
  const today = Math.floor(t / DAY);
  for (let day = today - 1; day <= today + WEEK_DAYS; day++) {
    const w = windowOf(hours, day, dayKindOf);
    if (w !== undefined && w.opens > t) return simTime(w.opens);
    if (w !== undefined && w.closes > t) return simTime(w.closes);
  }
  return undefined; // not reached: the schema refuses hours that never open
}
