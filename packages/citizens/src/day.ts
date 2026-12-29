/** The data of a citizen's day, in the `core` data pack (ADR-025): needs, activities and templates; and the plan made from it. */
import { DAY, HOUR, MINUTE } from '@cityscape/kernel';
import { z } from 'zod';
import type { LifeStage } from './households.js';

const percentage = z.int().min(0).max(100);
export const needsSchema = z.strictObject({ hunger: z.strictObject({ start: percentage, urgent: percentage }) });

/** The activities with rules of their own, in the order of their stored numbers. `walk` is every journey, and `queue` waiting in front of a full place. The data can have more, which follow. */
export const ACTIVITIES = Object.freeze(['sleep', 'relax', 'eat', 'work', 'study', 'shop', 'walk', 'queue'] as const);
/** The name of an activity in the data. */
export type Activity = string;
const minutes = z.int().min(0);
/** `hunger` is the rate, in billionths per ms. */
const activity = z.strictObject({ hunger: z.int() });
const timedActivity = activity.extend({ minutes: minutes.min(1) });
export const activitiesSchema = z.object({ sleep: activity, relax: activity, eat: timedActivity, work: activity, study: activity, shop: timedActivity, walk: activity, queue: activity }).catchall(activity);

export const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time from "00:00" to "23:59"');
const byStage = z.strictObject({ adult: time, student: time, retiree: time, child: time });
/** Times compare as text. */
const window = z.tuple([time, time]).refine(([starts, ends]) => starts < ends, 'must end after it starts');
export const dayTemplatesSchema = z.strictObject({
  /** On a day without work or school. */
  getUp: byStage,
  bedtime: byStage,
  /** The shifts of each facility type. A weekend shift is also for holidays. */
  work: z.record(z.string(), z.array(z.strictObject({ days: z.enum(['weekday', 'weekend']), hours: window })).min(1)),
  /** School hours, on weekdays. */
  study: window,
  /** Minutes from getting up to leaving. */
  morning: minutes,
  /** People arrive 0 to this many minutes before work or school starts. */
  early: minutes,
  /** `getUp` and `bedtime` are 0 to this many minutes later. */
  spread: minutes,
});
export type DayTemplates = z.output<typeof dayTemplatesSchema>;

/** The `rushHour` section of the `cities` pack: what people in a world with streets do about the lines of cars (PHASE_6_PLAN.md §5.1). In minutes. */
export const rushHourSchema = z.strictObject({
  /** People leave work and school 0 to this many minutes after the end, so that they are not all at the door in the same second. */
  leave: z.number().min(0),
  /** How much earlier families set off for school. */
  school: minutes,
});

export const msOfDay = (hhmm: string): number => Number(hhmm.slice(0, 2)) * HOUR + Number(hhmm.slice(3)) * MINUTE;

/**
 * Which random number of the day `random` returns. The numbers are part of the random key: never reuse one.
 * The four of an outing are whether, when, what for and where. `escort` is how early a parent brings the children to school. `company` is whether the family comes, and `friend` is the first of four, one for each friend who is asked. `place` is the first of 48, one for each half hour, for choosing a place. `leave` is how late somebody leaves work or school, and `alarm` how long it takes them to come out after an alarm.
 */
export const DRAWS = Object.freeze({ early: 0, getUp: 1, bedtime: 2, outing: 3, outingStart: 4, outingActivity: 5, outingPlace: 6, escort: 7, company: 8, friend: 9, leave: 13, alarm: 14, place: 16 });

/** Times in ms since the start of the run. */
export interface DayPlan {
  readonly getUp: number;
  /** When to leave for work or school; 0 on a day without either. */
  readonly leave: number;
  readonly bedtime: number;
}

/**
 * `duty` is today's work or school, if any: when it starts, and how long the way there takes in ms. Nobody gets up later for it than on a
 * free day. `random(slot)` is in [0, 1).
 */
export function planDay(t: DayTemplates, day: number, stage: LifeStage, duty: { readonly starts: string; readonly way: number } | undefined, random: (slot: number) => number): DayPlan {
  /** A random 0 to `n` minutes, in whole seconds; both ends can occur. */
  const upTo = (n: number, slot: number): number => Math.floor(random(slot) * (60 * n + 1)) * 1000;
  const at = (hhmm: string): number => day * DAY + msOfDay(hhmm);
  const bedtime = at(t.bedtime[stage]) + upTo(t.spread, DRAWS.bedtime);
  const usual = at(t.getUp[stage]) + upTo(t.spread, DRAWS.getUp);
  if (duty === undefined) return { getUp: usual, leave: 0, bedtime };
  const leave = at(duty.starts) - duty.way - upTo(t.early, DRAWS.early);
  return { getUp: Math.min(leave - t.morning * MINUTE, usual), leave, bedtime };
}
