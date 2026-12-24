import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FULL, levelAfter, timeUntil } from '../src/hunger.js';

describe('the level of a need', () => {
  it('changes by the rate, and stops at 0 and at 100 percent', () => {
    expect([0, 10, 19, 20, 21].map((ms) => levelAfter(100, -5, ms))).toEqual([100, 50, 5, 0, 0]);
    expect([0, 1, 2, 3].map((ms) => levelAfter(FULL - 5, 3, ms))).toEqual([FULL - 5, FULL - 2, FULL, FULL]);
    expect([0, 1e15].map((ms) => levelAfter(7, 0, ms))).toEqual([7, 7]);
    expect([levelAfter(0, 0, 5), levelAfter(0, -3, 5), levelAfter(FULL, 3, 5)]).toEqual([0, 0, FULL]);
  });

  it('is at a limit after whole milliseconds, rounded up', () => {
    expect([timeUntil(100, -5, 50), timeUntil(100, -7, 50), timeUntil(50, 7, 100)]).toEqual([10, 8, 8]);
    expect([timeUntil(50, -5, 50), timeUntil(50, 0, 50)]).toEqual([0, 0]);
    expect([timeUntil(50, 0, 40), timeUntil(50, 5, 40), timeUntil(50, -5, 60)]).toEqual([Infinity, Infinity, Infinity]);
  });

  const level = fc.integer({ min: 0, max: FULL });
  it('falls to a limit at exactly the calculated millisecond', () => {
    fc.assert(
      fc.property(level, level, fc.integer({ min: 1, max: 2000 }), (a, b, rate) => {
        const [limit, start] = [Math.min(a, b), Math.max(a, b)];
        const ms = timeUntil(start, -rate, limit);
        expect(levelAfter(start, -rate, ms)).toBeLessThanOrEqual(limit);
        if (ms > 0) expect(levelAfter(start, -rate, ms - 1)).toBeGreaterThan(limit);
      }),
    );
  });

  it('is exactly at a bound with very large rates and times', () => {
    const large = fc.integer({ min: FULL, max: Number.MAX_SAFE_INTEGER });
    fc.assert(
      fc.property(level, large, large, (start, rate, ms) => {
        expect([levelAfter(start, -rate, ms), levelAfter(start, rate, ms)]).toEqual([0, FULL]);
      }),
    );
  });
});
