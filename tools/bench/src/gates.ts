/**
 * G0, G1s, A2, G2 and G3 gates [T] (PERFORMANCE §12, PHASE_0_PLAN §7.1, P0-8, A0-2; PHASE_1_COMPLETION PF1; A2-5 of the roadmap; PHASE_3_PLAN §7; PHASE_4_PLAN §7). They are evaluated on every run
 * for information but decide pass/fail only on the reference machine (`reference-m1pro`).
 */
import type { BenchResult } from './harness.js';
import { CHARACTERS } from './suites/city.js';

export interface Gate {
  readonly id: string;
  readonly bench: string;
  /** `timings.<label>.median` or `derived.<name>`. */
  readonly metric: string;
  readonly limit: number;
  readonly unit: string;
  readonly source: string;
  /** A target of another size, shown beside the value. It never decides. */
  readonly comparison?: true;
}

export const GATES: readonly Gate[] = [
  { id: 'G0-sched', bench: 'sched-1e6', metric: 'timings.total.median', limit: 1500, unit: 'ms', source: 'A0-2, SD-6: 10⁶ events drain ≤ 1.5 s' },
  { id: 'G0-instant', bench: 'advance-sparse', metric: 'derived.perInstantUs', limit: 2, unit: 'µs', source: 'P0-8: per-instant loop overhead ≤ 2 µs' },
  { id: 'G0-save', bench: 'snapshot-50k', metric: 'timings.save.median', limit: 1500, unit: 'ms', source: 'P0-8, SD-7: save ≤ 1.5 s (deflate)' },
  { id: 'G0-load', bench: 'snapshot-50k', metric: 'timings.load.median', limit: 3000, unit: 'ms', source: 'P0-8, SD-7: load ≤ 3 s (deflate)' },
  { id: 'G1s-day', bench: 'g1s-day-100', metric: 'timings.advance.median', limit: 500, unit: 'ms', source: 'PF1: one day of the city ≤ 0.5 s' },
  { id: 'G1s-week', bench: 'g1s-week-100', metric: 'timings.advance.median', limit: 3000, unit: 'ms', source: 'PF1: one week of the city ≤ 3 s' },
  ...CHARACTERS.flatMap((character): Gate[] => {
    const city = { bench: `g2-city-${character}`, unit: 'ms' };
    return [
      { id: 'A2-town-day', bench: `a2-town-${character}`, metric: 'timings.advance.median', limit: 3000, unit: 'ms', source: 'A2-5: one day with 1,000 people ≤ 3 s' },
      { id: 'G2-create', ...city, metric: 'timings.create.median', limit: 10_000, source: 'A2-6: creating a run with 10,000 people ≤ 10 s' },
      { id: 'G2-day', ...city, metric: 'timings.day.median', limit: 10_000, source: 'G2: one day with 10,000 people, on average over a week ≤ 10 s' },
      { id: 'G2-save', ...city, metric: 'timings.save.median', limit: 1000, source: 'A2-6: save ≤ 1 s' },
      { id: 'G2-load', ...city, metric: 'timings.load.median', limit: 2000, source: 'A2-6: load ≤ 2 s' },
      { id: 'G2-memory', ...city, metric: 'derived.memory', limit: 250, unit: 'MB', source: 'A2-5: memory after a week ≤ 250 MB' },
      { id: 'G2-person', ...city, metric: 'derived.perPerson', limit: 0.8, unit: 'KB', source: 'G2: one person in the tables ≤ 0.8 KB' },
      { id: 'G2-wakeUp', ...city, metric: 'timings.wakeUpP95.median', limit: 0.04, source: 'G2, CS-6: 95% of all wake-ups of a person ≤ 0.04 ms' },
      { id: 'G2-plan', ...city, metric: 'timings.planP95.median', limit: 0.05, source: 'G2, CS-6: 95% of all plans of a day ≤ 0.05 ms' },
      { id: 'G3-drive', ...city, metric: 'timings.driveP95.median', limit: 2, source: 'G3, MO-7: 95% of all questions for a drive ≤ 2 ms' },
      { id: 'G4-ride', ...city, metric: 'timings.rideP95.median', limit: 5, source: 'G4, MO-7: 95% of all questions for the best way by bus and train ≤ 5 ms' },
      { id: 'P6-rain', ...city, metric: 'timings.rainStarts.median', limit: 50, source: 'PHASE_6_PLAN §8: everybody on foot in the morning gets new times when the rain starts ≤ 50 ms' },
      { id: 'EV-7', bench: `ev7-events-${character}`, unit: 'ms', metric: 'timings.perSecond.median', limit: 0.2, source: 'EV-7: 20 active events ≤ 0.2 ms of CPU for each second of the city' },
    ];
  }),
  // Early validation (PHASE_8_PLAN §9.1, T4). Only creating the city has a target for 15,000 people (PERFORMANCE_STRATEGY §10.2).
  ...CHARACTERS.flatMap((character): Gate[] => {
    const city = { bench: `m15-city-${character}`, unit: 'ms', comparison: true as const };
    return [
      { id: 'M15-create', ...city, metric: 'timings.create.median', limit: 10_000, source: 'the target for 15,000 people' },
      { id: 'M15-day', ...city, metric: 'timings.day.median', limit: 30_000, source: 'the target for 10,000 people' },
      { id: 'M15-hour', ...city, metric: 'timings.slowestHour.median', limit: 6000, source: 'what 600x allows' },
      { id: 'M15-memory', ...city, metric: 'derived.memory', limit: 250, unit: 'MB', source: 'the target for 10,000 people' },
      { id: 'M15-save', ...city, metric: 'timings.save.median', limit: 1000, source: 'the target for 10,000 people' },
      { id: 'M15-load', ...city, metric: 'timings.load.median', limit: 2000, source: 'the target for 10,000 people' },
      { id: 'M15-wakeUp', ...city, metric: 'timings.wakeUpP95.median', limit: 0.04, source: 'the limit of G2 for 10,000 people' },
      { id: 'M15-plan', ...city, metric: 'timings.planP95.median', limit: 0.05, source: 'the limit of G2 for 10,000 people' },
      { id: 'M15-rain', ...city, metric: 'timings.rainStarts.median', limit: 50, source: 'the limit of P6-rain for 10,000 people' },
    ];
  }),
];

export const REFERENCE_MACHINE_ID = 'reference-m1pro';

export interface GateResult {
  readonly id: string;
  readonly bench: string;
  readonly metric: string;
  readonly limit: number;
  readonly unit: string;
  /** Measured value (null: the bench was not run). */
  readonly value: number | null;
  readonly pass: boolean | null;
  /** True only on the reference machine with the full G0 suite. */
  readonly decisive: boolean;
}

export function metricValue(b: BenchResult | undefined, metric: string): number | undefined {
  if (b === undefined) return undefined;
  const [kind, name, stat] = metric.split('.');
  if (kind === 'timings' && name !== undefined && stat !== undefined) {
    const s = b.timings[name] as unknown as Record<string, unknown> | undefined;
    const v = s?.[stat];
    return typeof v === 'number' ? v : undefined;
  }
  if (kind === 'derived' && name !== undefined) return b.derived[name]?.value;
  return undefined;
}

export function evaluateGates(benches: Readonly<Record<string, BenchResult>>, decisive: boolean, gates: readonly Gate[] = GATES): GateResult[] {
  return gates.map((g) => {
    const value = metricValue(benches[g.bench], g.metric) ?? null;
    return { id: g.id, bench: g.bench, metric: g.metric, limit: g.limit, unit: g.unit, value, pass: value === null ? null : value <= g.limit, decisive: decisive && g.comparison !== true };
  });
}
