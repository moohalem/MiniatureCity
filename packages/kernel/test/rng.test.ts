import { describe, expect, it } from 'vitest';
import {
  KernelError, createRng, dailyCounter, hash4, hashString, keyed, mix32, rand, rand53, restoreRng, streamId,
} from '../src/index.js';

const S = streamId(7);

describe('keyed randomness (SIMULATION §7.1, ADR-008)', () => {
  it('is a pure function of (seed, stream, entity, counter)', () => {
    expect(rand(42, S, 4211, 37)).toBe(rand(42, S, 4211, 37));
    expect(rand53(42, S, 4211, 37)).toBe(rand53(42, S, 4211, 37));
    const draws = new Set([rand(42, S, 1, 0), rand(43, S, 1, 0), rand(42, streamId(8), 1, 0), rand(42, S, 2, 0), rand(42, S, 1, 1)]);
    expect(draws.size).toBe(5);
  });

  it('is pinned by golden values (a change here changes every run)', () => {
    expect([hash4(0, 0, 0, 0), hash4(1, 2, 3, 4), hash4(0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff)]).toMatchInlineSnapshot(`
      [
        3930038756,
        4124885005,
        3551199656,
      ]
    `);
    expect(mix32(0)).toBe(0);
    expect(mix32(1)).toBe(mix32(1));
  });

  it('returns values in [0, 1); rand53 uses 53 bits', () => {
    let fractional53 = 0;
    for (let c = 0; c < 10_000; c++) {
      const a = rand(9, S, 3, c);
      const b = rand53(9, S, 3, c);
      expect(a >= 0 && a < 1 && b >= 0 && b < 1).toBe(true);
      if ((b * 2 ** 32) % 1 !== 0) fractional53++;
    }
    expect(fractional53).toBeGreaterThan(9_900);
  });

  it('a citizen\'s draws do not depend on other citizens or on iteration order', () => {
    const forward = [0, 1, 2, 3, 4].map((e) => rand(5, S, e, 0));
    const backward = [4, 3, 2, 1, 0].map((e) => rand(5, S, e, 0)).reverse();
    expect(forward).toEqual(backward);
  });

  it('KeyedRng advances a per-entity counter in the owner\'s column', () => {
    const counters = new Uint32Array(4);
    const r = keyed(1, S, 2, counters);
    const a = r.next();
    const b = r.next();
    expect([a, b]).toEqual([rand(1, S, 2, 0), rand(1, S, 2, 1)]);
    expect(Array.from(counters)).toEqual([0, 0, 2, 0]);
    expect(r.at(0)).toBe(a);
    counters[2] = 0xffff_ffff;
    expect(() => r.next()).toThrow(KernelError);
    expect(() => keyed(1, S, 4, counters)).toThrow(KernelError);
  });

  it('dailyCounter = day × 64 + slot', () => {
    expect(dailyCounter(37, 5)).toBe(37 * 64 + 5);
    expect(() => dailyCounter(1, 64)).toThrow(KernelError);
    expect(() => dailyCounter(-1, 0)).toThrow(KernelError);
    expect(() => streamId(-1)).toThrow(KernelError);
  });
});

describe('sequential streams for generation', () => {
  it('are reproducible from (seed, label) and pinned by golden values', () => {
    const a = createRng(123, 'roads');
    const b = createRng(123, 'roads');
    const xs = Array.from({ length: 5 }, () => a.nextU32());
    expect(Array.from({ length: 5 }, () => b.nextU32())).toEqual(xs);
    expect(xs).toMatchInlineSnapshot(`
      [
        3984665495,
        166283446,
        2941968027,
        509373433,
        1554447108,
      ]
    `);
    expect(createRng(124, 'roads').nextU32()).not.toBe(xs[0]);
    expect(createRng(123, 'parcels').nextU32()).not.toBe(xs[0]);
  });

  it('fork depends on the parent key and label, not on how much the parent has drawn', () => {
    const p1 = createRng(1, 'world');
    const p2 = createRng(1, 'world');
    for (let i = 0; i < 1000; i++) p2.next();
    expect(p1.fork('stage-a').nextU32()).toBe(p2.fork('stage-a').nextU32());
    expect(p1.fork('stage-a').nextU32()).not.toBe(p1.fork('stage-b').nextU32());
  });

  it('int(lo, hi) is in range and covers it', () => {
    const r = createRng(5, 'int');
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = r.int(-3, 4);
      expect(v >= -3 && v < 4 && Number.isInteger(v)).toBe(true);
      seen.add(v);
    }
    expect(seen.size).toBe(7);
    expect(r.int(0, 2 ** 32) >= 0).toBe(true);
    expect(() => r.int(3, 3)).toThrow(KernelError);
    expect(() => r.int(0, 2 ** 32 + 1)).toThrow(KernelError);
  });

  it('state() / restoreRng() resume exactly', () => {
    const r = createRng(77, 'snap');
    for (let i = 0; i < 10; i++) r.next();
    const s = r.state();
    const copy = restoreRng(s);
    expect(Array.from({ length: 20 }, () => copy.nextU32())).toEqual(Array.from({ length: 20 }, () => r.nextU32()));
    expect(copy.fork('x').nextU32()).toBe(r.fork('x').nextU32());
    expect(() => restoreRng(new Uint32Array(4))).toThrow(KernelError);
    expect(() => createRng(-1, 'x')).toThrow(KernelError);
  });

  it('hashString is stable and seed-sensitive', () => {
    expect(hashString('abc')).toBe(hashString('abc'));
    expect(hashString('abc')).not.toBe(hashString('abd'));
    expect(hashString('abc', 1)).not.toBe(hashString('abc', 2));
  });
});
