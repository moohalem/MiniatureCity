/**
 * Relative comparison against a baseline (PERFORMANCE §9 "relative gates", PHASE_0_PLAN §7.2):
 * every timed median and every derived metric of the current run against the same metric of a
 * baseline recorded on a comparable machine. A metric regresses when it is worse by more than the
 * threshold (default 10%). Runs on different machines are `not-comparable`, never a pass or fail.
 *
 * Coverage: a `pass` means every metric of the baseline was compared. If no metric was compared, or
 * any baseline bench or metric is missing from the current run (or has no usable value), the
 * verdict is `not-comparable` with a note per gap, so an incomplete or stale baseline can never make
 * the gate green. A regression found among the metrics that were compared is still `regression`.
 * A bench whose deterministic facts differ from the baseline's measured a different workload, so
 * none of its metrics are compared (all count as gaps).
 * A derived metric counts as compared only when its `unit` and `better` direction match the
 * baseline's exactly; otherwise it is incompatible, which is a gap like a missing metric.
 * Benches or metrics that only the current run has are noted and do not affect the verdict.
 * With `changedToo` a bench with other facts is compared all the same: over months the city does other things on
 * the same day, and the time for that day must not grow unnoticed.
 */
import type { BenchFile } from './result.js';
import { comparableKey } from './machine.js';

export type CompareVerdict = 'pass' | 'regression' | 'not-comparable';

export interface MetricDelta {
  readonly bench: string;
  readonly metric: string;
  readonly baseline: number;
  readonly current: number;
  /** Relative change in the "worse" direction: +0.12 = 12% worse. */
  readonly worse: number;
  readonly regression: boolean;
}

export interface Comparison {
  readonly verdict: CompareVerdict;
  readonly threshold: number;
  readonly deltas: readonly MetricDelta[];
  /** Baseline metrics that could not be compared (`bench metric`); non-empty means `not-comparable` unless a regression was found. */
  readonly missing: readonly string[];
  readonly notes: readonly string[];
}

export const DEFAULT_THRESHOLD = 0.1;

export function compareResults(current: BenchFile, baseline: BenchFile, threshold = DEFAULT_THRESHOLD, changedToo = false): Comparison {
  if (!(threshold > 0 && threshold < 10)) throw new RangeError('threshold must be in (0, 10)');
  const notes: string[] = [];
  if (current.suite !== baseline.suite) return { verdict: 'not-comparable', threshold, deltas: [], missing: [], notes: [`suites differ: ${current.suite} vs baseline ${baseline.suite}`] };
  const a = comparableKey(current.machine);
  const b = comparableKey(baseline.machine);
  if (a !== b) return { verdict: 'not-comparable', threshold, deltas: [], missing: [], notes: [`machines differ: ${a} vs baseline ${b}`] };
  const deltas: MetricDelta[] = [];
  const missing: string[] = [];
  for (const name of Object.keys(current.benches)) if (!(name in baseline.benches)) notes.push(`${name}: not in the baseline`);
  for (const [name, base] of Object.entries(baseline.benches)) {
    const cur = current.benches[name];
    if (cur === undefined) {
      notes.push(`${name}: in the baseline but not run`);
      for (const label of Object.keys(base.timings)) missing.push(`${name} timings.${label}.median`);
      for (const k of Object.keys(base.derived)) missing.push(`${name} derived.${k}`);
      continue;
    }
    const changed = JSON.stringify(cur.facts) !== JSON.stringify(base.facts);
    if (changed && changedToo) notes.push(`${name}: the workload differs from the baseline's, and is compared all the same`);
    else if (changed) {
      // Different facts mean a different workload was timed: none of this bench's metrics compare.
      notes.push(`${name}: deterministic facts changed since the baseline (the workload differs; not compared)`);
      for (const label of Object.keys(base.timings)) missing.push(`${name} timings.${label}.median`);
      for (const k of Object.keys(base.derived)) missing.push(`${name} derived.${k}`);
      continue;
    }
    const push = (metric: string, c: number, bv: number, higherBetter: boolean): void => {
      const worse = higherBetter ? bv / c - 1 : c / bv - 1;
      deltas.push({ bench: name, metric, baseline: bv, current: c, worse: Number(worse.toFixed(4)), regression: worse > threshold });
    };
    const usable = (x: number | undefined): x is number => x !== undefined && Number.isFinite(x) && x > 0;
    for (const [label, bs] of Object.entries(base.timings)) {
      const metric = `timings.${label}.median`;
      const c = cur.timings[label]?.median;
      if (usable(bs.median) && usable(c)) push(metric, c, bs.median, false);
      else missing.push(`${name} ${metric}`);
    }
    for (const [k, bd] of Object.entries(base.derived)) {
      const dv = cur.derived[k];
      if (dv !== undefined && (dv.unit !== bd.unit || dv.better !== bd.better)) {
        // Same key, different definition: the values cannot be compared.
        notes.push(`${name} derived.${k}: incompatible with the baseline (${bd.unit}, ${bd.better} is better → ${dv.unit}, ${dv.better} is better)`);
        missing.push(`${name} derived.${k}`);
      } else if (usable(bd.value) && dv !== undefined && usable(dv.value)) push(`derived.${k}`, dv.value, bd.value, bd.better === 'higher');
      else missing.push(`${name} derived.${k}`);
    }
    for (const label of Object.keys(cur.timings)) if (!(label in base.timings)) notes.push(`${name} timings.${label}.median: not in the baseline`);
    for (const k of Object.keys(cur.derived)) if (!(k in base.derived)) notes.push(`${name} derived.${k}: not in the baseline`);
  }
  for (const m of missing) notes.push(`${m}: in the baseline but not compared (missing or unusable in this run)`);
  if (deltas.length === 0) notes.push('no metric was compared');
  const verdict: CompareVerdict = deltas.some((x) => x.regression) ? 'regression' : deltas.length === 0 || missing.length > 0 ? 'not-comparable' : 'pass';
  return { verdict, threshold, deltas, missing, notes };
}

export function formatComparison(c: Comparison): string {
  const lines = [`bench compare: ${c.verdict.toUpperCase()} (a metric regresses when more than ${(c.threshold * 100).toFixed(0)}% worse; + = worse)`];
  for (const x of c.deltas) {
    const pct = `${x.worse >= 0 ? '+' : ''}${(x.worse * 100).toFixed(1)}%`;
    lines.push(`  ${x.regression ? 'REGRESSION' : 'ok        '} ${`${x.bench} ${x.metric}`.padEnd(48)} ${String(x.baseline).padStart(12)} → ${String(x.current).padEnd(12)} ${pct}`);
  }
  for (const n of c.notes) lines.push(`  note: ${n}`);
  return `${lines.join('\n')}\n`;
}

/** The best value of each metric in several runs of one suite on one machine. Whatever else a hired machine does only makes a run slower. */
export function bestOf(runs: readonly BenchFile[]): BenchFile {
  const [first, ...others] = runs;
  if (first === undefined) throw new RangeError('bestOf: no runs');
  const benches = Object.fromEntries(
    Object.entries(first.benches).map(([name, bench]) => {
      const all = [bench, ...others.map((f) => f.benches[name]).filter((b) => b !== undefined)];
      const timings = Object.fromEntries(Object.entries(bench.timings).map(([k, t]) => [k, { ...t, median: Math.min(...all.map((b) => b.timings[k]?.median ?? Infinity)) }]));
      const derived = Object.fromEntries(
        Object.entries(bench.derived).map(([k, d]) => {
          const values = all.map((b) => b.derived[k]?.value).filter((v) => v !== undefined);
          return [k, { ...d, value: d.better === 'higher' ? Math.max(...values) : Math.min(...values) }];
        }),
      );
      return [name, { ...bench, timings, derived }];
    }),
  );
  return { ...first, benches };
}
