import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dmath } from '../src/index.js';
import { BINARY, SPECIALS, UNARY, binaryInput, seededInputs, unaryInput } from './dmath-cases.js';
import { bitsHex, fromBitsHex } from './support/ulp.js';

/**
 * Golden bit vectors (PHASE_0_PLAN.md T1.3). The same file is checked in headless Chromium by
 * apps/web/e2e/kernel-dmath.spec.ts, proving Node and Chrome produce identical bits.
 * Regenerate only on an intentional dmath change: UPDATE_GOLDEN=1 pnpm vitest run dmath-golden
 */
export interface Golden {
  readonly unary: Record<string, [string, string][]>; // [input bits, output bits]
  readonly binary: Record<string, [string, string, string][]>;
}

const FILE = fileURLToPath(new URL('./fixtures/dmath-golden.json', import.meta.url));
const PER_FN = 256;

function build(): Golden {
  const unary: Golden['unary'] = {};
  const binary: Golden['binary'] = {};
  for (const fn of UNARY) {
    const r = seededInputs(0x601d + fn.charCodeAt(0) * 31 + fn.length);
    const xs = [...SPECIALS, ...Array.from({ length: PER_FN }, () => unaryInput(fn, r))];
    unary[fn] = xs.map((x) => [bitsHex(x), bitsHex(dmath[fn](x))]);
  }
  for (const fn of BINARY) {
    const r = seededInputs(0x601d + fn.charCodeAt(0) * 31 + fn.length);
    const ps = Array.from({ length: PER_FN }, () => binaryInput(fn, r));
    binary[fn] = ps.map(([a, b]) => [bitsHex(a), bitsHex(b), bitsHex(dmath[fn](a, b))]);
  }
  return { unary, binary };
}

describe('dmath golden bit vectors', () => {
  it('every output matches the committed bits exactly', () => {
    if (process.env['UPDATE_GOLDEN'] === '1') writeFileSync(FILE, `${JSON.stringify(build(), null, 1)}\n`);
    const golden = JSON.parse(readFileSync(FILE, 'utf8')) as Golden;
    let checked = 0;
    for (const [fn, rows] of Object.entries(golden.unary)) {
      const f = dmath[fn as (typeof UNARY)[number]];
      for (const [x, y] of rows) {
        expect(bitsHex(f(fromBitsHex(x))), `${fn}(${fromBitsHex(x)})`).toBe(y);
        checked++;
      }
    }
    for (const [fn, rows] of Object.entries(golden.binary)) {
      const f = dmath[fn as (typeof BINARY)[number]];
      for (const [a, b, y] of rows) {
        expect(bitsHex(f(fromBitsHex(a), fromBitsHex(b))), `${fn}(${fromBitsHex(a)}, ${fromBitsHex(b)})`).toBe(y);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(UNARY.length * PER_FN + BINARY.length * PER_FN - 1);
  });
});
