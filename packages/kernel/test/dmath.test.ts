import { describe, expect, it } from 'vitest';
import { dmath } from '../src/index.js';
import { BINARY, SPECIALS, UNARY, binaryInput, seededInputs, unaryInput, type Binary, type Unary } from './dmath-cases.js';
import { ulpDistance } from './support/ulp.js';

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
