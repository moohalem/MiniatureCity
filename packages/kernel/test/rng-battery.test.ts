import { describe, expect, it } from 'vitest';
import { createRng, hash4, rand, rand53, streamId } from '../src/index.js';
import { Correlation, bitTests, chiSquareConfirmed, chiSquareUniform, correlationBound, popcount32, serialCorrelations } from './support/stats.js';

/**
 * RNG statistical battery (PHASE_0_PLAN.md §6.3, acceptance A0-3). PR tier: 10⁶ draws per test with a
 * fixed seed set. Nightly: RNG_BATTERY_DRAWS=1e8 and a rotating seed (RNG_BATTERY_SEED), printed on
 * failure so the run can be reproduced.
 */
const N = Number(process.env['RNG_BATTERY_DRAWS'] ?? '1000000');
const SEED = Number(process.env['RNG_BATTERY_SEED'] ?? '20261213') >>> 0;
const Z_MAX = 4.5;
const S = streamId(3);
const T = 600_000;

const ctx = `seed=${SEED} n=${N}`;

describe(`RNG battery (${ctx})`, () => {
  it('chi-square uniformity over 1024 bins: rand, rand53 and sfc32 streams', () => {
    const results = {
      rand: chiSquareConfirmed(N, 1024, (i) => rand(SEED, S, i % 4096, Math.floor(i / 4096))),
      rand53: chiSquareConfirmed(N, 1024, (i) => rand53(SEED, S, Math.floor(i / 4096), i % 4096)),
      sfc32: (() => {
        const r = createRng(SEED, 'battery');
        return chiSquareConfirmed(N, 1024, () => r.next());
      })(),
    };
    for (const [name, { ok, ps }] of Object.entries(results)) {
      const said = `${name} chi-square p=${ps.join(', ')} (${ctx})`;
      if (ok && ps.length > 1) console.warn(`outside of 0.001 to 0.999 once, and not again in ${ps.length - 1} further parts: ${said}`);
      expect(ok, said).toBe(true);
    }
  }, T);

  it('serial correlation at lags 1..8 along the counter and along sfc32 output', () => {
    let c = 0;
    const r = createRng(SEED, 'serial');
    const series = {
      counter: serialCorrelations(N, 8, () => rand(SEED, S, 17, c++)),
      sfc32: serialCorrelations(N, 8, () => r.next()),
    };
    const bound = correlationBound(N, Z_MAX);
    for (const [name, rs] of Object.entries(series)) {
      rs.forEach((v, i) => expect(Math.abs(v), `${name} lag ${i + 1}: r=${v}, bound ${bound} (${ctx})`).toBeLessThan(bound));
    }
  }, T);

  it('cross-key independence: adjacent entity, adjacent stream, adjacent seed, sibling forks', () => {
    const entity = new Correlation();
    const stream = new Correlation();
    const seed = new Correlation();
    const forks = new Correlation();
    const root = createRng(SEED, 'forks');
    const f1 = root.fork('a');
    const f2 = root.fork('b');
    for (let i = 0; i < N; i++) {
      const a = rand(SEED, S, 100, i);
      entity.add(a, rand(SEED, S, 101, i));
      stream.add(a, rand(SEED, streamId(4), 100, i));
      seed.add(a, rand((SEED + 1) >>> 0, S, 100, i));
      forks.add(f1.next(), f2.next());
    }
    const bound = correlationBound(N, Z_MAX);
    for (const [name, corr] of Object.entries({ entity, stream, seed, forks })) {
      const v = corr.value();
      expect(Math.abs(v), `adjacent ${name}: r=${v}, bound ${bound} (${ctx})`).toBeLessThan(bound);
    }
  }, T);

  it('avalanche: flipping any of the 128 key bits flips each output bit with p = 0.5 ± 0.01', () => {
    const trials = Math.max(100_000, Math.floor(N / 10));
    const r = createRng(SEED, 'avalanche');
    const flips = new Float64Array(128 * 32);
    for (let t = 0; t < trials; t++) {
      const k = [r.nextU32(), r.nextU32(), r.nextU32(), r.nextU32()] as [number, number, number, number];
      const base = hash4(k[0], k[1], k[2], k[3]);
      for (let word = 0; word < 4; word++) {
        for (let bit = 0; bit < 32; bit++) {
          const kk: [number, number, number, number] = [k[0], k[1], k[2], k[3]];
          kk[word] = ((kk[word] ?? 0) ^ (1 << bit)) >>> 0;
          let diff = (base ^ hash4(kk[0], kk[1], kk[2], kk[3])) >>> 0;
          const row = (word * 32 + bit) * 32;
          while (diff !== 0) {
            const ob = 31 - Math.clz32(diff & -diff);
            flips[row + ob] = (flips[row + ob] ?? 0) + 1;
            diff &= diff - 1;
          }
        }
      }
    }
    let worst = 0;
    let where = '';
    for (let i = 0; i < flips.length; i++) {
      const dev = Math.abs((flips[i] ?? 0) / trials - 0.5);
      if (dev > worst) {
        worst = dev;
        where = `input bit ${Math.floor(i / 32)}, output bit ${i % 32}`;
      }
    }
    expect(worst, `worst avalanche deviation ${worst} at ${where} over ${trials} trials (${ctx})`).toBeLessThan(0.01);
  }, T);

  it('monobit and runs tests on the raw 32-bit output', () => {
    const words = Math.max(1000, Math.floor(N / 32) * 32);
    let i = 0;
    const r = createRng(SEED, 'bits');
    const results = { keyed: bitTests(words, () => hash4(SEED, S, 5, i++)), sfc32: bitTests(words, () => r.nextU32()) };
    for (const [name, { monobitZ, runsZ }] of Object.entries(results)) {
      expect(Math.abs(monobitZ), `${name} monobit z=${monobitZ} (${ctx})`).toBeLessThan(Z_MAX);
      expect(Math.abs(runsZ), `${name} runs z=${runsZ} (${ctx})`).toBeLessThan(Z_MAX);
    }
    expect(popcount32(0xffffffff)).toBe(32);
    // the runs statistic is sensitive: an alternating stream must fail it
    expect(Math.abs(bitTests(1000, () => 0xaaaaaaaa).runsZ)).toBeGreaterThan(Z_MAX);
}, T);

  it('has teeth: obviously broken generators fail it', () => {
    const n = 100_000;
    // too regular: a perfect sweep over the bins has chi-square 0, p = 1
    expect(chiSquareUniform(n, 1024, (i) => (i % 1024) / 1024).p).toBeGreaterThan(0.999);
    // too regular in each part, and a slightly uneven one: the further parts do not excuse them
    expect(chiSquareConfirmed(n, 1024, (i) => (i % 1024) / 1024).ok).toBe(false);
    expect(chiSquareConfirmed(n, 1024, (i) => rand(1, S, 1, i) ** 1.05).ok).toBe(false);
    // strongly serially correlated
    let x = 0;
    const lag1 = serialCorrelations(n, 1, () => (x = (x + 0.0101) % 1))[0] ?? 0;
    expect(Math.abs(lag1)).toBeGreaterThan(correlationBound(n, Z_MAX));
    // a key word that is ignored makes adjacent entities identical
    const weak = new Correlation();
    for (let i = 0; i < n; i++) weak.add(hash4(1, 2, 0, i), hash4(1, 2, 0, i));
    expect(weak.value()).toBeGreaterThan(0.99);
  });
});
