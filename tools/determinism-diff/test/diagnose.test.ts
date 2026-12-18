import type { Checkpoint, RunRecord } from '@cityscape/sim-host';
import { describe, expect, it } from 'vitest';
import { between, bisectTime, commonCheckpoints, diagnose, formatReport, type Prober } from '../src/index.js';

const MIN = 60_000;

const header = (configId = 1, until = 10 * MIN): RunRecord['header'] => ({
  kind: 'cityscape.run-record',
  format: 1,
  config: {},
  configId,
  until,
  detail: 'columns',
  detailEvery: 1,
  reproduce: [],
  producer: 'test',
});

/** A record whose minute m has hashes derived from `state(m)`, at the given detail. */
function record(minutes: number, opts: { configId?: number; until?: number; detail?: 'domains' | 'stores' | 'columns'; contributors?: boolean; complete?: boolean; mutate?: (m: number, c: MutableCp) => void; skip?: number[] } = {}): RunRecord {
  const cps: Checkpoint[] = [];
  for (let m = 1; m <= minutes; m++) {
    if (opts.skip?.includes(m)) continue;
    const c: MutableCp = {
      t: m * MIN,
      global: 1000 + m,
      domains: { env: 10 + m, toy: 20 + m },
      contributors: { scheduler: 30 + m, clock: 40 + m },
      stores: {
        'env/weather': { hash: 50 + m, segments: { temp: 60 + m, $meta: 70 + m } },
        'toy/toyAgent': { hash: 80 + m, segments: { counter: 90 + m, energy: 100 + m, $live: 110 + m } },
        'toy/toyStats': { hash: 120 + m, segments: { n: 130 + m } },
      },
    };
    opts.mutate?.(m, c);
    if (opts.contributors === false || opts.detail === 'domains') delete c.contributors;
    if (opts.detail === 'domains') delete c.stores;
    if (opts.detail === 'stores') for (const s of Object.values(c.stores ?? {})) delete s.segments;
    cps.push(c as Checkpoint);
  }
  const complete = opts.complete ?? true;
  return { header: header(opts.configId, opts.until ?? minutes * MIN), checkpoints: cps, complete, ...(complete ? { end: minutes * MIN } : {}) };
}
interface MutableCp {
  t: number;
  global: number;
  domains: Record<string, number>;
  contributors?: Record<string, number>;
  stores?: Record<string, { hash: number; segments?: Record<string, number> }>;
}

/** From minute `from` on, B's toy/toyAgent.<col> (and everything above it) differs. */
const diverge = (from: number, col = 'energy') => (m: number, c: MutableCp): void => {
  if (m < from) return;
  c.global += 5000;
  c.domains['toy'] = (c.domains['toy'] ?? 0) + 5000;
  const s = c.stores?.['toy/toyAgent'];
  if (s !== undefined) {
    s.hash += 5000;
    if (s.segments !== undefined) s.segments[col] = (s.segments[col] ?? 0) + 5000;
  }
};

describe('diagnose', () => {
  it('reports identical runs', () => {
    const d = diagnose(record(10), record(10));
    expect(d.verdict).toBe('identical');
    expect(d.compared).toBe(10);
    expect(formatReport(['a', 'b'], d)).toContain('IDENTICAL');
  });

  it('refuses runs with different configs', () => {
    const d = diagnose(record(3), record(3, { configId: 2 }));
    expect(d.verdict).toBe('incompatible');
    expect(formatReport(['a', 'b'], d)).toContain('NOT COMPARABLE');
  });

  it('finds the earliest divergent minute and the column, with full detail', () => {
    const d = diagnose(record(10), record(10, { mutate: diverge(4) }));
    expect(d.verdict).toBe('divergent');
    expect(d.earliest).toEqual({ t: 4 * MIN, a: 1004, b: 6004 });
    expect(d.lastEqual).toBe(3 * MIN);
    const l = d.localisation;
    expect(l?.level).toBe('column');
    expect(l?.t).toBe(4 * MIN);
    expect(l?.domains).toEqual([{ name: 'toy', a: 24, b: 5024 }]);
    expect(l?.store).toEqual({ name: 'toy/toyAgent', a: 84, b: 5084 });
    expect(l?.column).toEqual({ name: 'energy', a: 104, b: 5104, structural: false });
    expect(l?.contributors).toEqual([]);
    const text = formatReport(['a', 'b'], d);
    expect(text).toContain('earliest divergent checkpoint: d1 00:04:00.000');
    expect(text).toContain('column   energy');
  });

  it('names the first differing segment in segment order, and marks structural ones', () => {
    const d = diagnose(record(5), record(5, { mutate: (m, c) => { diverge(2, '$live')(m, c); diverge(2, 'energy')(m, c); } }));
    expect(d.localisation?.column).toMatchObject({ name: 'energy', structural: false });
    expect(d.localisation?.segments?.map((s) => s.name)).toEqual(['energy', '$live']);
    const s = diagnose(record(5), record(5, { mutate: diverge(2, '$live') }));
    expect(s.localisation?.column).toMatchObject({ name: '$live', structural: true });
    expect(formatReport(['a', 'b'], s)).toContain('structural');
  });

  it('stops at the store when columns were not recorded', () => {
    const d = diagnose(record(5, { detail: 'stores' }), record(5, { detail: 'stores', mutate: diverge(2) }));
    expect(d.localisation?.level).toBe('store');
    expect(d.localisation?.column).toBeUndefined();
    expect(d.notes.join(' ')).toContain('--detail columns');
  });

  it('stops at the domain when stores were not recorded', () => {
    const d = diagnose(record(5, { detail: 'domains' }), record(5, { detail: 'domains', mutate: diverge(2) }));
    expect(d.verdict).toBe('divergent');
    expect(d.localisation?.level).toBe('domain');
    expect(d.localisation?.stores).toBeUndefined();
    expect(d.notes.join(' ')).toContain('per-store hashes were not recorded');
    expect(formatReport(['a', 'b'], d)).toContain('(not recorded)');
  });

  it('takes detail from a later checkpoint when the earliest has less, and says so', () => {
    const sparse = (m: number, c: MutableCp): void => {
      if (m % 5 !== 0) {
        delete c.stores;
        delete c.contributors;
      }
    };
    const a = record(10, { mutate: sparse });
    const b = record(10, { mutate: (m, c) => { diverge(3)(m, c); sparse(m, c); } });
    const d = diagnose(a, b);
    expect(d.earliest?.t).toBe(3 * MIN);
    expect(d.localisation?.t).toBe(5 * MIN);
    expect(d.localisation?.level).toBe('column');
    expect(d.notes.join(' ')).toContain('first later divergent checkpoint with more detail');
  });

  it('attributes a difference in host state only', () => {
    const d = diagnose(record(4), record(4, { mutate: (m, c) => { if (m >= 2) { c.global += 1; if (c.contributors) c.contributors['scheduler'] = 1; } } }));
    expect(d.localisation?.level).toBe('host');
    expect(d.localisation?.contributors).toEqual([{ name: 'scheduler', a: 32, b: 1 }]);
    expect(d.notes.join(' ')).toContain('only host state differs');
  });

  it('says when the data cannot localise a difference', () => {
    const hostOnly = (m: number, c: MutableCp): void => {
      if (m >= 2) c.global += 1;
    };
    const d = diagnose(record(4, { detail: 'domains' }), record(4, { detail: 'domains', mutate: hostOnly }));
    expect(d.verdict).toBe('insufficient');
    expect(d.localisation?.level).toBe('global');
    expect(d.notes.join(' ')).toContain('host contributor hashes were not recorded');
    expect(formatReport(['a', 'b'], d)).toContain('insufficient detail');
    const withContrib = diagnose(record(4), record(4, { mutate: hostOnly }));
    expect(withContrib.verdict).toBe('insufficient');
    expect(withContrib.notes.join(' ')).toContain('no recorded component does');
  });

  it('never calls partly compared runs identical (PR #10 review)', () => {
    // A truncated prefix: B stopped after minute 10 of 120; the first 10 minutes match.
    const prefix = diagnose(record(120), record(10, { complete: false }));
    expect(prefix.verdict).toBe('insufficient');
    expect(prefix.earliest).toBeUndefined();
    expect(prefix.compared).toBe(10);
    expect(prefix.notes.join(' ')).toContain('all 10 common checkpoints are equal, up to t=600000, but a record was cut short; the records cover different checkpoint times');
    expect(formatReport(['a', 'b'], prefix)).toContain('EQUAL WHERE COMPARED (insufficient coverage)');
    // Both complete, but B ends early (a shorter run).
    const shorter = diagnose(record(120), record(10));
    expect(shorter.verdict).toBe('insufficient');
    expect(shorter.notes.join(' ')).toContain('the runs end at different times (7200000 vs 600000)');
    // Gaps: a minute missing from one record.
    const gap = diagnose(record(10), record(10, { skip: [5] }));
    expect(gap.verdict).toBe('insufficient');
    expect(gap.notes.join(' ')).toContain('the records cover different checkpoint times');
    // Same checkpoints, different end markers.
    const ends = diagnose(record(10), { ...record(10), end: 11 * MIN });
    expect(ends.verdict).toBe('insufficient');
    // A shared checkpoint that differs is still divergent, whatever the coverage.
    expect(diagnose(record(120), record(10, { complete: false, mutate: diverge(4) })).verdict).toBe('divergent');
    expect(diagnose(record(10), record(10)).verdict).toBe('identical');
  });

  it('requires every minute up to the requested end, even when both records lack the same ones (PR #10 review 2)', () => {
    const both = diagnose(record(10, { skip: [5] }), record(10, { skip: [5] }));
    expect(both.verdict).toBe('insufficient');
    expect(both.notes.join(' ')).toContain('record A lacks 1 minute checkpoint(s) up to its requested end (first: t=300000)');
    // Both ended at minute 10 although 20 were requested.
    const early = diagnose(record(10, { until: 20 * MIN }), record(10, { until: 20 * MIN }));
    expect(early.verdict).toBe('insufficient');
    expect(early.notes.join(' ')).toContain('record A ends at 600000, before its requested end 1200000');
    expect(early.notes.join(' ')).toContain('record B ends at 600000');
    // Divergence detection is unchanged.
    expect(diagnose(record(10, { skip: [5] }), record(10, { skip: [5], mutate: diverge(7) })).verdict).toBe('divergent');
  });

  it('handles missing data: no common times, gaps, cut-short records, early and non-persistent divergence', () => {
    const none = diagnose(record(3), { ...record(3), checkpoints: [] });
    expect(none.verdict).toBe('insufficient');
    expect(none.earliest).toBeUndefined();
    expect(formatReport(['a', 'b'], none)).toContain('INSUFFICIENT DATA');
    const gaps = diagnose(record(6, { skip: [2, 3] }), record(6, { complete: false }));
    expect(gaps.verdict).toBe('insufficient');
    expect(gaps.compared).toBe(4);
    expect(gaps.notes.join(' ')).toContain('record B has no end line');
    expect(gaps.notes.join(' ')).toContain('only 4 checkpoint times');
    expect(diagnose(record(2, { complete: false }), record(2)).notes[0]).toContain('record A has no end line');
    const first = diagnose(record(3), record(3, { mutate: diverge(1) }));
    expect(first.lastEqual).toBeUndefined();
    expect(first.notes.join(' ')).toContain('already differ at the first common checkpoint');
    const flicker = diagnose(record(5), record(5, { mutate: (m, c) => { if (m === 2) diverge(2)(m, c); } }));
    expect(flicker.notes.join(' ')).toContain('not persistent');
    expect(commonCheckpoints(record(3, { skip: [1] }), record(3, { skip: [3] })).map(([x]) => x.t)).toEqual([2 * MIN]);
  });
});

describe('bisection by game time', () => {
  /** A side whose state changes at every ms; B's differs from `from` on (in column `col`). */
  const side = (label: string, from = Infinity, calls: number[][] = []): Prober => ({
    label,
    probe: async (times) => {
      calls.push([...times]);
      return times.map((t) => {
        const off = t >= from ? 7 : 0;
        return {
          t,
          global: (t * 3 + off) >>> 0,
          domains: { toy: t + off },
          contributors: { clock: t },
          stores: { 'toy/toyAgent': { hash: t + off, segments: { counter: t, energy: t + off } } },
        };
      });
    },
  });

  it('spreads probe times evenly and strictly inside the interval', () => {
    expect(between(0, 10, 3)).toEqual([3, 5, 8]);
    expect(between(0, 4, 15)).toEqual([1, 2, 3]);
    expect(between(5, 6, 15)).toEqual([]);
  });

  it('finds the exact first differing instant within a minute and localises it', async () => {
    const calls: number[][] = [];
    const r = await bisectTime(side('A'), side('B', 1_234_598, calls), 1_200_000, 1_260_000);
    expect(r.status).toBe('found');
    expect(r.t).toBe(1_234_598);
    expect(r.lastEqual).toBe(1_234_597);
    expect(r.localisation?.level).toBe('column');
    expect(r.localisation?.column?.name).toBe('energy');
    expect(r.rounds).toBeLessThanOrEqual(5);
    expect(r.probes).toBe(2 * r.rounds);
    expect(calls.every((c) => c.length <= 17)).toBe(true);
    const narrow = await bisectTime(side('A'), side('B', 11), 10, 11);
    expect(narrow).toMatchObject({ status: 'found', t: 11, lastEqual: 10, rounds: 1 });
  });

  it('reports a divergence that does not reproduce, probes that disagree with their record, and bad probe output', async () => {
    const same = await bisectTime(side('A'), side('B'), 0, 60_000);
    expect(same.status).toBe('not-reproduced');
    expect(same.message).toContain('does not reproduce in this environment');
    const recorded = { a: new Map([[60_000, 1]]), b: new Map<number, number>() };
    const mismatch = await bisectTime(side('A'), side('B', 30_000), 0, 60_000, { recorded });
    expect(mismatch.status).toBe('bad-probe');
    expect(mismatch.message).toContain('A: the probe gives');
    const early = await bisectTime(side('A'), side('B', 0), 0, 60_000);
    expect(early.status).toBe('bad-probe');
    expect(early.message).toContain('already differ at t=0');
    const fromStart = await bisectTime(side('A'), side('B', 0), 0, 60_000, { loKnownEqual: false });
    expect(fromStart).toMatchObject({ status: 'found', t: 0 });
    const short: Prober = { label: 'S', probe: async () => [] };
    expect((await bisectTime(side('A'), short, 0, 10)).message).toContain('S: the probe returned 0 checkpoints');
  });

  it('flags a difference that comes and goes', async () => {
    const flicker: Prober = {
      label: 'B',
      probe: async (times) => times.map((t) => ({ t, global: t >= 50 && t < 60 ? 1 : 0, domains: {} })),
    };
    const flat: Prober = { label: 'A', probe: async (times) => times.map((t) => ({ t, global: 0, domains: {} })) };
    const r = await bisectTime(flat, { ...flicker, probe: async (times) => (await flicker.probe(times)).map((c) => (c.t === 100 ? { ...c, global: 1 } : c)) }, 0, 100, { fanout: 20 });
    expect(r.status).toBe('found');
    expect(r.t).toBe(50);
    expect(r.message).toContain('not persistent');
  });
});
