/** Sample statistics (PHASE_0_PLAN §7.2: min, median, p95). */

export interface Stats {
  readonly n: number;
  readonly min: number;
  readonly median: number;
  /** Nearest-rank 95th percentile. */
  readonly p95: number;
  readonly max: number;
  readonly mean: number;
  /** Coefficient of variation (stdev / mean; 0 for a single sample or a zero mean). */
  readonly cv: number;
}

const round = (x: number, digits = 6): number => Number(x.toPrecision(digits));

export function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) throw new RangeError('quantile of an empty sample');
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  return sorted[rank - 1] as number;
}

export function median(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('median of an empty sample');
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}

export function summarize(xs: readonly number[]): Stats {
  if (xs.length === 0) throw new RangeError('summary of an empty sample');
  const s = [...xs].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const variance = s.length > 1 ? s.reduce((a, b) => a + (b - mean) ** 2, 0) / (s.length - 1) : 0;
  return {
    n: s.length,
    min: round(s[0] as number),
    median: round(median(s)),
    p95: round(quantile(s, 0.95)),
    max: round(s[s.length - 1] as number),
    mean: round(mean),
    cv: mean > 0 ? round(Math.sqrt(variance) / mean, 4) : 0,
  };
}
