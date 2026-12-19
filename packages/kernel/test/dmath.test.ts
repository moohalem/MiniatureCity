import { describe, expect, it } from 'vitest';
import { dmath } from '../src/index.js';
import { BINARY, SPECIALS, UNARY, binaryInput, seededInputs, unaryInput, type Binary, type Unary } from './dmath-cases.js';
import { bitsHex, fromBitsHex, ulpDistance } from './support/ulp.js';

// PHASE_0_PLAN.md T1.3: ≤ 2 ulp versus Math.* over 10⁶ sampled inputs per function.
const SAMPLES = Number(process.env['DMATH_SAMPLES'] ?? '1000000');
const MAX_ULP = 2;

const unaryRef: Record<Unary, (x: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, log: Math.log, atan: Math.atan,
};
const binaryRef: Record<Binary, (a: number, b: number) => number> = { pow: Math.pow, atan2: Math.atan2 };

describe('dmath accuracy vs Math.* (SIMULATION §7.3, ADR-009)', () => {
  for (const fn of UNARY) {
    it(`${fn}: ≤ ${MAX_ULP} ulp over ${SAMPLES} samples`, () => {
      const r = seededInputs(0x5eed + fn.length * 97 + fn.charCodeAt(0));
      let worst = 0;
      let worstAt = 0;
      for (let i = 0; i < SAMPLES; i++) {
        const x = unaryInput(fn, r);
        const d = ulpDistance(dmath[fn](x), unaryRef[fn](x));
        if (d > worst) {
          worst = d;
          worstAt = x;
        }
      }
      expect(worst, `${fn}(${worstAt}) differs by ${worst} ulp`).toBeLessThanOrEqual(MAX_ULP);
    }, 120_000);
  }

  for (const fn of BINARY) {
    it(`${fn}: ≤ ${MAX_ULP} ulp over ${SAMPLES} samples`, () => {
      const r = seededInputs(0xbead + fn.charCodeAt(0));
      let worst = 0;
      let worstAt: [number, number] = [0, 0];
      for (let i = 0; i < SAMPLES; i++) {
        const [a, b] = binaryInput(fn, r);
        const d = ulpDistance(dmath[fn](a, b), binaryRef[fn](a, b));
        if (d > worst) {
          worst = d;
          worstAt = [a, b];
        }
      }
      expect(worst, `${fn}(${worstAt.join(', ')}) differs by ${worst} ulp`).toBeLessThanOrEqual(MAX_ULP);
    }, 120_000);
  }
});

describe('dmath special values match ECMAScript exactly (incl. signed zero and NaN)', () => {
  for (const fn of UNARY) {
    it(fn, () => {
      for (const x of SPECIALS) {
        const got = dmath[fn](x);
        const want = unaryRef[fn](x);
        if (Number.isNaN(want) || Object.is(want, 0) || Object.is(want, -0) || !Number.isFinite(want)) {
          expect(Object.is(got, want), `${fn}(${x}) = ${got}, want ${want}`).toBe(true);
        } else {
          expect(ulpDistance(got, want), `${fn}(${x})`).toBeLessThanOrEqual(MAX_ULP);
        }
      }
    });
  }
  for (const fn of BINARY) {
    it(fn, () => {
      for (const a of SPECIALS) {
        for (const b of SPECIALS) {
          const got = dmath[fn](a, b);
          const want = binaryRef[fn](a, b);
          if (Number.isNaN(want) || Object.is(want, 0) || Object.is(want, -0) || !Number.isFinite(want)) {
            expect(Object.is(got, want), `${fn}(${a}, ${b}) = ${got}, want ${want}`).toBe(true);
          } else {
            expect(ulpDistance(got, want), `${fn}(${a}, ${b})`).toBeLessThanOrEqual(MAX_ULP);
          }
        }
      }
    });
  }
});

describe('dmath NaN results are the canonical quiet NaN on every CPU', () => {
  // Regression: invalid operations (Inf - Inf, 0 / 0) make 0xfff8… on x86-64 and 0x7ff8… on ARM64,
  // so sin(Infinity) differed between the CI runner and an M1 Pro. dmath must return 0x7ff8… always.
  const CANON = '7ff8000000000000';
  const nans = ['7ff8000000000000', 'fff8000000000000', '7ff8000000000001', 'fff0000000000001', '7ff0000000000001'].map(fromBitsHex);
  const unaryNaN: Record<Unary, number[]> = {
    sin: [Infinity, -Infinity, ...nans],
    cos: [Infinity, -Infinity, ...nans],
    tan: [Infinity, -Infinity, ...nans],
    exp: nans,
    log: [-1, -0.5, -Number.MIN_VALUE, -Number.MAX_VALUE, -Infinity, ...nans],
    atan: nans,
  };
  const binaryNaN: Record<Binary, [number, number][]> = {
    pow: [[-2, 0.5], [-8, 1 / 3], [-1, 0.5], [1, NaN], [1, Infinity], [-1, -Infinity], [2, NaN], [NaN, 2], ...nans.map((n): [number, number] => [n, n])],
    atan2: [[NaN, 1], [1, NaN], ...nans.map((n): [number, number] => [n, 0]), ...nans.map((n): [number, number] => [-0, n])],
  };
  for (const fn of UNARY) {
    it(`${fn}: every NaN result has bits ${CANON}`, () => {
      for (const x of unaryNaN[fn]) expect(bitsHex(dmath[fn](x)), `${fn}(${bitsHex(x)})`).toBe(CANON);
    });
  }
  for (const fn of BINARY) {
    it(`${fn}: every NaN result has bits ${CANON}`, () => {
      for (const [a, b] of binaryNaN[fn]) expect(bitsHex(dmath[fn](a, b)), `${fn}(${bitsHex(a)}, ${bitsHex(b)})`).toBe(CANON);
    });
  }
  it('non-NaN results keep their sign (zeros and infinities are not touched)', () => {
    expect(Object.is(dmath.sin(-0), -0)).toBe(true);
    expect(Object.is(dmath.atan2(-0, 1), -0)).toBe(true);
    expect(dmath.log(0)).toBe(-Infinity);
    expect(dmath.pow(-0, -1)).toBe(-Infinity);
  });
});
