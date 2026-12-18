/**
 * Relative comparison against a baseline (PERFORMANCE §9 "relative gates", PHASE_0_PLAN §7.2):
 * every timed median and every derived metric of the current run against the same metric of a
 * baseline recorded on a comparable machine. A metric regresses when it is worse by more than the
 * threshold (default 10%). Runs on different machines are `not-comparable`, never a pass or fail.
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
  readonly notes: readonly string[];
}

export const DEFAULT_THRESHOLD = 0.1;

export function compareResults(current: BenchFile, baseline: BenchFile, threshold = DEFAULT_THRESHOLD): Comparison {
  if (!(threshold > 0 && threshold < 10)) throw new RangeError('threshold must be in (0, 10)');
  const notes: string[] = [];
  if (current.suite !== baseline.suite) return { verdict: 'not-comparable', threshold, deltas: [], notes: [`suites differ: ${current.suite} vs baseline ${baseline.suite}`] };
  const a = comparableKey(current.machine);
  const b = comparableKey(baseline.machine);
  if (a !== b) return { verdict: 'not-comparable', threshold, deltas: [], notes: [`machines differ: ${a} vs baseline ${b}`] };
  const deltas: MetricDelta[] = [];
  for (const [name, cur] of Object.entries(current.benches)) {
    const base = baseline.benches[name];
    if (base === undefined) {
      notes.push(`${name}: not in the baseline`);
      continue;
    }
    if (JSON.stringify(cur.facts) !== JSON.stringify(base.facts)) notes.push(`${name}: deterministic facts changed since the baseline (the workload differs; timings compared anyway)`);
    const push = (metric: string, c: number, bv: number, higherBetter: boolean): void => {
      const worse = higherBetter ? bv / c - 1 : c / bv - 1;
      deltas.push({ bench: name, metric, baseline: bv, current: c, worse: Number(worse.toFixed(4)), regression: worse > threshold });
    };
    for (const [label, s] of Object.entries(cur.timings)) {
      const bs = base.timings[label];
      if (bs !== undefined && bs.median > 0) push(`timings.${label}.median`, s.median, bs.median, false);
    }
    for (const [k, dv] of Object.entries(cur.derived)) {
      const bd = base.derived[k];
      if (bd !== undefined && bd.value > 0 && dv.value > 0) push(`derived.${k}`, dv.value, bd.value, dv.better === 'higher');
    }
  }
  for (const name of Object.keys(baseline.benches)) if (!(name in current.benches)) notes.push(`${name}: in the baseline but not run`);
  return { verdict: deltas.some((x) => x.regression) ? 'regression' : 'pass', threshold, deltas, notes };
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
