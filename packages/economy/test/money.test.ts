import { describe, expect, it } from 'vitest';
import { economySchema } from '../src/index.js';

const MAX = Number.MAX_SAFE_INTEGER;
const good = { reserve: 0, prices: { shop: 1 }, wages: { 'general-store': MAX } };

/** Where the problems are. */
const problems = (data: unknown): string[] => {
  const r = economySchema.safeParse(data);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('economySchema', () => {
  it('accepts whole cents up to the largest exact integer, and converts nothing', () => {
    expect(economySchema.parse(good)).toEqual(good);
    expect(problems({ reserve: MAX, prices: { eat: MAX, stroll: 0 }, wages: {} })).toEqual([]);
  });

  it.each([-1, 1.5, MAX + 1, Number.NaN, '100'])('refuses %s as a price or a wage', (cents) => {
    expect(problems({ ...good, prices: { shop: cents } })).toEqual(['prices.shop']);
    expect(problems({ ...good, wages: { cafe: cents } })).toEqual(['wages.cafe']);
  });

  it('refuses 0 as a wage', () => {
    expect(problems({ ...good, wages: { cafe: 0 } })).toEqual(['wages.cafe']);
  });

  it.each([-1, 0.5, MAX + 1])('refuses %s as the reserve', (reserve) => {
    expect(problems({ ...good, reserve })).toEqual(['reserve']);
  });

  it('refuses a wrong name and an unknown field', () => {
    expect(problems({ ...good, prices: { Shop: 100 } })).toEqual(['prices.Shop']);
    expect(problems({ ...good, rent: 100 })).toEqual(['']);
  });
});
