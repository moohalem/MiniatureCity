/** Choosing a place for a meal or for groceries (ADR-034): every candidate loses points, and chance decides between them. */
import { dmath, MINUTE } from '@cityscape/kernel';
import { z } from 'zod';

const count = z.int().min(1);
/** Whole meals. `start` and `low` are per member of the household; `purchase` is what one visit to a shop brings. */
export const portionsSchema = z.strictObject({ start: z.int().min(0), low: count, lowWithChild: count, purchase: count });
/** What makes a place less attractive by one point: minutes of walking, or percent of the free budget. */
export const choiceSchema = z.strictObject({ walkMinutes: count, budgetPercent: count });

export interface Candidate {
  readonly place: number;
  /** The walk there and from there to where the person belongs, in ms. */
  readonly walk: number;
  /** The price in percent of the free budget; 0 if it does not matter. */
  readonly cost: number;
}

/** The chance of each candidate, proportional to e^score. */
export function chances(candidates: readonly Candidate[], weights: z.output<typeof choiceSchema>): number[] {
  const scores = candidates.map(({ walk, cost }) => -walk / MINUTE / weights.walkMinutes - cost / weights.budgetPercent);
  // Relative to the best one, so that the sum is at least 1.
  const best = Math.max(...scores);
  const parts = scores.map((s) => dmath.exp(s - best));
  const sum = parts.reduce((a, b) => a + b, 0);
  return parts.map((p) => p / sum);
}

/** The candidate that `random`, in [0, 1), picks; `undefined` if there is none. */
export function choose(candidates: readonly Candidate[], weights: z.output<typeof choiceSchema>, random: number): Candidate | undefined {
  let left = random;
  // The last one also takes what rounding leaves over.
  return candidates.length === 0 ? undefined : candidates[chances(candidates, weights).findIndex((p) => (left -= p) < 0)] ?? candidates.at(-1);
}
