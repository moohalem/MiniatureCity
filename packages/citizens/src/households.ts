/**
 * The `households` section of the `core` data pack (ADR-025): kinds of household, and how many of
 * each live in the district. The order matters: earlier households choose their home, school and
 * jobs first.
 */
import { z } from 'zod';

const name = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter');

/**
 * `adult` has a job, `student` has a school seat, `retiree` has neither. A `child` is 4 to 10 years old and has a school
 * seat too, but is never on the way or at home without a parent, who is an adult of the household.
 */
export const LIFE_STAGES = Object.freeze(['adult', 'student', 'retiree', 'child'] as const);
export type LifeStage = (typeof LIFE_STAGES)[number];

const householdKind = z.strictObject({
  id: name,
  count: z.int().min(1),
  members: z.array(z.enum(LIFE_STAGES)).min(1),
  /** What each household owns at the start, in cents. */
  savings: z.int().min(0),
  /** What the home costs, in percent of the household's income. */
  rent: z.int().min(0).max(100),
});

/**
 * The domain's settings in `SimConfig`: how many times the household list is used, one after the other, and how many of 100 households
 * have a car. Without them, it is used once, and nobody has a car.
 */
export const settingsSchema = z.strictObject({ householdLists: z.int().min(0), cars: z.number().min(0).max(100).default(0) }).default({ householdLists: 1, cars: 0 });

export const householdsSchema = z.array(householdKind).superRefine((kinds, ctx) => {
  kinds.forEach((k, i) => {
    if (k.members.includes('child') && !k.members.includes('adult')) ctx.addIssue({ code: 'custom', path: [i, 'members'], message: 'has a child but no adult' });
    if (kinds.findIndex((other) => other.id === k.id) !== i) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `repeats the household '${k.id}'` });
  });
});
