import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  KernelError, MAX_GEN, MAX_INDEX, NULL_HANDLE, handleGen, handleIndex, isNullHandle, makeHandle, nextGeneration,
} from '../src/index.js';

describe('handles (ARCHITECTURE §8)', () => {
  it('packs a 24-bit index and an 8-bit generation into an unsigned 32-bit integer', () => {
    const h = makeHandle<'citizen'>(MAX_INDEX, MAX_GEN);
    expect(h).toBe(0xff_ff_ff_fe);
    expect(h).toBeGreaterThan(0);
    expect(handleIndex(h)).toBe(MAX_INDEX);
    expect(handleGen(h)).toBe(MAX_GEN);
  });

  it('round-trips every index/generation pair', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: MAX_INDEX }), fc.integer({ min: 0, max: MAX_GEN }), (i, g) => {
        const h = makeHandle(i, g);
        expect([handleIndex(h), handleGen(h)]).toEqual([i, g]);
        expect(Number.isInteger(h) && h >= 0 && h <= 0xffff_ffff).toBe(true);
        expect(isNullHandle(h)).toBe(false);
      }),
      { numRuns: 2000 },
    );
  });

  it('generation wraps from 255 to 0', () => {
    expect(nextGeneration(0)).toBe(1);
    expect(nextGeneration(254)).toBe(255);
    expect(nextGeneration(255)).toBe(0);
  });

  it('rejects out-of-range parts and reserves the null handle', () => {
    expect(() => makeHandle(MAX_INDEX + 1, 0)).toThrow(KernelError);
    expect(() => makeHandle(-1, 0)).toThrow(KernelError);
    expect(() => makeHandle(0, 256)).toThrow(KernelError);
    expect(() => makeHandle(1.5, 0)).toThrow(KernelError);
    expect(isNullHandle(NULL_HANDLE)).toBe(true);
    expect(handleIndex(NULL_HANDLE)).toBe(0xff_ffff);
  });
});
