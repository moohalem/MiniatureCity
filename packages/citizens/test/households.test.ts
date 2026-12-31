import { describe, expect, it } from 'vitest';
import { householdsSchema } from '../src/index.js';

const family = { id: 'family-of-3', count: 10, members: ['adult', 'adult', 'student'], savings: 50_000, rent: 20 };

/** Where the problems are. */
const problems = (kinds: unknown): string[] => {
  const r = householdsSchema.safeParse(kinds);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('householdsSchema', () => {
  it('accepts households in the order given, and converts nothing', () => {
    const kinds = [family, { id: 'retiree', count: 1, members: ['retiree'], savings: 0, rent: 25 }];
    expect(householdsSchema.parse(kinds)).toEqual(kinds);
  });

  it('refuses a repeated id, a wrong count, nobody, an unknown life stage and savings that are not exact cents', () => {
    expect(problems([family, { ...family }])).toEqual(['1.id']);
    expect(problems([{ ...family, count: 0 }])).toEqual(['0.count']);
    expect(problems([{ ...family, count: 1.5 }])).toEqual(['0.count']);
    expect(problems([{ ...family, members: [] }])).toEqual(['0.members']);
    expect(problems([{ ...family, members: ['adult', 'baby'] }])).toEqual(['0.members.1']);
    for (const rent of [-1, 101, 0.5]) expect(problems([{ ...family, rent }])).toEqual(['0.rent']);
    for (const savings of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) expect(problems([{ ...family, savings }])).toEqual(['0.savings']);
    expect(problems([{ ...family, age: 40 }])).toEqual(['0']);
  });

  it('refuses a small child without an adult', () => {
    expect(problems([{ ...family, members: ['student', 'child'] }])).toEqual(['0.members']);
    expect(problems([{ ...family, members: ['child', 'adult'] }])).toEqual([]);
  });
});
