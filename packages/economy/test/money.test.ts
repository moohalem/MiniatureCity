import { describe, expect, it } from 'vitest';
import { economySchema } from '../src/index.js';

const MAX = Number.MAX_SAFE_INTEGER;
const good = {
  reserve: 0, prices: { shop: 1 }, wages: { 'general-store': MAX, school: 1 }, pension: 0, childBenefit: 0, line: 0, fare: 0, car: 0,
  costs: { 'general-store': 25 }, cityPays: ['school'], till: 0, companyReserve: 0, weeksToKeep: 6,
};

/** Where the problems are. */
const problems = (data: unknown): string[] => {
  const r = economySchema.safeParse(data);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('economySchema', () => {
  it('accepts whole cents up to the largest exact integer, and converts nothing', () => {
    expect(economySchema.parse(good)).toEqual(good);
    expect(problems({ ...good, reserve: MAX, prices: { eat: MAX, stroll: 0 } })).toEqual([]);
  });

  it.each([-1, 1.5, MAX + 1, Number.NaN, '100'])('refuses %s as a price or a wage', (cents) => {
    expect(problems({ ...good, prices: { shop: cents } })).toEqual(['prices.shop']);
    expect(problems({ ...good, wages: { ...good.wages, cafe: cents } })).toEqual(['wages.cafe']);
  });

  it('refuses 0 as a wage', () => {
    expect(problems({ ...good, wages: { ...good.wages, cafe: 0 } })).toEqual(['wages.cafe']);
  });

  it.each([-1, 0.5, MAX + 1])('refuses %s as the reserve', (reserve) => {
    expect(problems({ ...good, reserve })).toEqual(['reserve']);
  });

  it('refuses costs of more than the sales, and of a type that has no wage or is paid by the city', () => {
    for (const percent of [-1, 0.5, 101]) expect(problems({ ...good, costs: { 'general-store': percent } })).toEqual(['costs.general-store']);
    expect(problems({ ...good, costs: { cafe: 70, school: 1 } })).toEqual(['costs.cafe', 'costs.school']);
    expect(problems({ ...good, cityPays: ['school', 'library'] })).toEqual(['cityPays.1']);
  });

  it('refuses a wrong name and an unknown field', () => {
    expect(problems({ ...good, prices: { Shop: 100 } })).toEqual(['prices.Shop']);
    expect(problems({ ...good, rent: 100 })).toEqual(['']);
  });
});
