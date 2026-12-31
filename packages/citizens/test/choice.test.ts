import { MINUTE } from '@cityscape/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { chances, choose, type Candidate } from '../src/choice.js';
import { choiceSchema, portionsSchema } from '../src/index.js';

const weights = { walkMinutes: 10, budgetPercent: 10 };
const at = (place: number, minutes: number, cost = 0): Candidate => ({ place, walk: minutes * MINUTE, cost });

describe('the schemas', () => {
  it('refuse numbers that are not whole or below 1; only `start` may be 0', () => {
    const portions = { start: 0, low: 3, lowWithChild: 4, purchase: 20 };
    expect(portionsSchema.parse(portions)).toEqual(portions);
    expect(choiceSchema.parse(weights)).toEqual(weights);
    for (const [field, wrong] of [['start', -1], ['low', 0], ['lowWithChild', 0], ['purchase', 0], ['purchase', 1.5]]) expect(portionsSchema.safeParse({ ...portions, [field!]: wrong }).success).toBe(false);
    for (const [field, wrong] of [['walkMinutes', 0], ['walkMinutes', 0.5], ['budgetPercent', 0]]) expect(choiceSchema.safeParse({ ...weights, [field!]: wrong }).success).toBe(false);
  });
});

describe('the choice of a place', () => {
  it('gives a place e times the chance of one that has a point less', () => {
    const [near, far, dear] = chances([at(0, 5), at(1, 15), at(2, 5, 10)], weights);
    expect(near! / far!).toBeCloseTo(Math.E, 10);
    expect(near! / dear!).toBeCloseTo(Math.E, 10);
    expect(near! + far! + dear!).toBeCloseTo(1, 10);
  });

  it('never gets more likely with a longer walk or a higher price, and always has chances that add up to 1', () => {
    const [minutes, cost] = [fc.integer({ min: 0, max: 100_000 }), fc.double({ min: 0, max: 100, noNaN: true })];
    fc.assert(
      fc.property(fc.array(fc.tuple(minutes, cost), { minLength: 1, maxLength: 5 }), minutes, cost, (others, moreMinutes, moreCost) => {
        const all = others.map(([m, c], i) => at(i, m, c));
        const [first, ...rest] = all;
        const chance = chances(all, weights)[0]!;
        const worse = { ...first!, walk: first!.walk + moreMinutes * MINUTE, cost: first!.cost + moreCost };
        expect(chances([worse, ...rest], weights)[0]).toBeLessThanOrEqual(chance + 1e-12);
        expect(chances(all, weights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
      }),
    );
  });

  it('picks each place as often as its chance says', () => {
    const candidates = [at(5, 0), at(6, 10), at(7, 3, 20)];
    const N = 10_000;
    const picks = Array.from({ length: N }, (_, i) => choose(candidates, weights, (i + 0.5) / N)!.place);
    chances(candidates, weights).forEach((p, i) => expect(picks.filter((place) => place === candidates[i]!.place).length / N).toBeCloseTo(p, 3));
  });

  it('has an answer whenever there is a candidate, and none without', () => {
    expect(choose([], weights, 0.5)).toBeUndefined();
    expect(choose([at(3, 1e9)], weights, 1 - 2 ** -32)!.place).toBe(3);
  });
});
