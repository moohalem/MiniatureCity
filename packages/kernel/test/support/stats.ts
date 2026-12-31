/**
 * Statistics for the RNG battery (PHASE_0_PLAN.md §6.3). Test-only; may use Math.* freely.
 * Thresholds are set at ~4.5 standard deviations so a correct generator fails far less than
 * 1 in 1,000 runs even across the whole battery. Only the limits for the chi-square test are narrower
 * (0.001 to 0.999): each of its three generators is outside in 1 of 500 runs by chance, see `chiSquareConfirmed`.
 */

/** Standard normal CDF via erf (Abramowitz & Stegun 7.1.26, |error| < 1.5e-7). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Upper-tail p-value of a chi-square statistic (Wilson–Hilferty approximation, good for df ≥ 30). */
export function chiSquarePValue(stat: number, df: number): number {
  const z = (Math.cbrt(stat / df) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
  return 1 - normalCdf(z);
}

export function chiSquareUniform(n: number, bins: number, draw: (i: number) => number): { stat: number; p: number } {
  const counts = new Float64Array(bins);
  for (let i = 0; i < n; i++) {
    const b = Math.floor(draw(i) * bins);
    counts[b] = (counts[b] ?? 0) + 1;
  }
  const e = n / bins;
  let stat = 0;
  for (const c of counts) stat += ((c - e) * (c - e)) / e;
  return { stat, p: chiSquarePValue(stat, bins - 1) };
}

const outside = (p: number): boolean => !(p > 0.001 && p < 0.999);

/**
 * The chi-square test, and if its p-value is outside of 0.001 to 0.999, the same test on `again` further parts of the
 * same numbers, each of `n` draws. Chance does not repeat, a fault of the generator does. Gives all p-values, and `ok` is
 * false if one of the further parts is outside too. `draw` gets the number of the draw, over all parts.
 */
export function chiSquareConfirmed(n: number, bins: number, draw: (i: number) => number, again = 10): { ok: boolean; ps: number[] } {
  const part = (k: number): number => chiSquareUniform(n, bins, (i) => draw(k * n + i)).p;
  const ps = [part(0)];
  if (!outside(ps[0]!)) return { ok: true, ps };
  for (let k = 1; k <= again; k++) ps.push(part(k));
  return { ok: !ps.slice(1).some(outside), ps };
}

/** Streaming Pearson correlation (constant memory, so nightly can run 10^8 draws). */
export class Correlation {
  #n = 0;
  #sa = 0;
  #sb = 0;
  #saa = 0;
  #sbb = 0;
  #sab = 0;
  add(a: number, b: number): void {
    this.#n++;
    this.#sa += a;
    this.#sb += b;
    this.#saa += a * a;
    this.#sbb += b * b;
    this.#sab += a * b;
  }
  get n(): number {
    return this.#n;
  }
  value(): number {
    const n = this.#n;
    const cov = this.#sab - (this.#sa * this.#sb) / n;
    const va = this.#saa - (this.#sa * this.#sa) / n;
    const vb = this.#sbb - (this.#sb * this.#sb) / n;
    return cov / Math.sqrt(va * vb);
  }
}

/** Lag-1..maxLag serial correlations of a stream of n values from `next`. */
export function serialCorrelations(n: number, maxLag: number, next: () => number): number[] {
  const corr = Array.from({ length: maxLag }, () => new Correlation());
  const ring = new Float64Array(maxLag);
  for (let i = 0; i < n; i++) {
    const x = next();
    for (let lag = 1; lag <= maxLag && lag <= i; lag++) corr[lag - 1]?.add(ring[(i - lag) % maxLag] ?? 0, x);
    ring[i % maxLag] = x;
  }
  return corr.map((c) => c.value());
}

/** |r| bound at `sigmas` standard deviations for n samples. */
export function correlationBound(n: number, sigmas = 4.5): number {
  return sigmas / Math.sqrt(n);
}

function popcount32(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24) & 0xff;
}

/** Monobit and Wald–Wolfowitz runs z-scores over the bit stream of `words` u32 values from `next`. */
export function bitTests(words: number, next: () => number): { monobitZ: number; runsZ: number } {
  let n1 = 0;
  let runs = 0;
  let prev = -1;
  for (let i = 0; i < words; i++) {
    const w = next() >>> 0;
    n1 += popcount32(w);
    // runs: count bit transitions inside the word plus the boundary with the previous word
    const first = (w >>> 31) & 1;
    if (first !== prev) runs++;
    runs += popcount32((w ^ (w << 1)) >>> 1 & 0x7fffffff);
    prev = w & 1;
  }
  const n = words * 32;
  const n0 = n - n1;
  const mean = 1 + (2 * n1 * n0) / n;
  const variance = (2 * n1 * n0 * (2 * n1 * n0 - n)) / (n * n * (n - 1));
  return { monobitZ: (n1 - n / 2) / Math.sqrt(n / 4), runsZ: (runs - mean) / Math.sqrt(variance) };
}

export { popcount32 };
