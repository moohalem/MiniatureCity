/**
 * Compares two run records (sim-host `run-record.ts`) and says how far the data supports a
 * diagnosis: identical, not comparable, divergent down to a domain, store or column (or to host
 * state), or not enough data. It never names a level the records cannot show: a store needs
 * per-store hashes, a column needs per-segment hashes, host state needs contributor hashes.
 */
import type { Checkpoint, RunRecord } from '@cityscape/sim-host';

export type Verdict = 'identical' | 'incompatible' | 'divergent' | 'insufficient';
/** How far a divergence was localised. */
export type Level = 'column' | 'store' | 'domain' | 'host' | 'global';

export interface HashPair {
  readonly name: string;
  /** Undefined: the name exists on the other side only. */
  readonly a: number | undefined;
  readonly b: number | undefined;
}

export interface Localisation {
  /** Game time of the checkpoint pair the detail comes from. */
  readonly t: number;
  readonly level: Level;
  readonly domains: readonly HashPair[];
  /** Host contributors that differ (undefined: not recorded on both sides). */
  readonly contributors: readonly HashPair[] | undefined;
  /** Stores that differ, `domain/store` (undefined: not recorded on both sides). */
  readonly stores: readonly HashPair[] | undefined;
  /** First differing store (in the record's store order) and its differing segments. */
  readonly store?: HashPair;
  /** Differing segments of `store` (undefined: segments not recorded on both sides). */
  readonly segments: readonly HashPair[] | undefined;
  /** First differing segment of `store` in segment order (data columns before `$` structure). */
  readonly column?: HashPair & { readonly structural: boolean };
}

export interface Diagnosis {
  readonly verdict: Verdict;
  /** Checkpoint times present in both records. */
  readonly compared: number;
  /** First common checkpoint whose global hashes differ. */
  readonly earliest?: { readonly t: number; readonly a: number; readonly b: number };
  /** Last common checkpoint before `earliest` with equal hashes (undefined: none). */
  readonly lastEqual?: number;
  /** Detail at `earliest`, or at the first later divergent checkpoint that has more detail. */
  readonly localisation?: Localisation;
  /** Plain-language findings and limits, in order. */
  readonly notes: readonly string[];
}

function pairs(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): HashPair[] {
  const names = [...Object.keys(a), ...Object.keys(b).filter((k) => !(k in a))];
  return names.filter((n) => a[n] !== b[n]).map((n) => ({ name: n, a: a[n], b: b[n] }));
}

const storeHashes = (c: Checkpoint): Record<string, number> | undefined => {
  if (c.stores === undefined) return undefined;
  const out: Record<string, number> = {};
  for (const [k, s] of Object.entries(c.stores)) out[k] = s.hash;
  return out;
};

const detailRank = (c: Checkpoint): number => (c.stores === undefined ? (c.contributors === undefined ? 0 : 1) : Object.values(c.stores).some((s) => s.segments !== undefined) ? 3 : 2);

/** Localises the difference between two checkpoints taken at the same time. */
export function localise(a: Checkpoint, b: Checkpoint): Localisation {
  const domains = pairs(a.domains, b.domains);
  const contributors = a.contributors !== undefined && b.contributors !== undefined ? pairs(a.contributors, b.contributors) : undefined;
  const sa = storeHashes(a);
  const sb = storeHashes(b);
  const stores = sa !== undefined && sb !== undefined ? pairs(sa, sb) : undefined;
  const store = stores?.[0];
  let segments: HashPair[] | undefined;
  if (store !== undefined) {
    const ga = a.stores?.[store.name]?.segments;
    const gb = b.stores?.[store.name]?.segments;
    if (ga !== undefined && gb !== undefined) segments = pairs(ga, gb);
  }
  const first = segments?.[0];
  const column = first === undefined ? undefined : { ...first, structural: first.name.startsWith('$') };
  let level: Level;
  if (column !== undefined) level = 'column';
  else if (store !== undefined) level = 'store';
  else if (domains.length > 0) level = 'domain';
  else if (contributors !== undefined && contributors.length > 0) level = 'host';
  else level = 'global';
  return {
    t: a.t,
    level,
    domains,
    contributors,
    stores,
    ...(store === undefined ? {} : { store }),
    segments,
    ...(column === undefined ? {} : { column }),
  };
}

/** Common checkpoint pairs, in time order. */
export function commonCheckpoints(a: RunRecord, b: RunRecord): [Checkpoint, Checkpoint][] {
  const out: [Checkpoint, Checkpoint][] = [];
  let j = 0;
  for (const ca of a.checkpoints) {
    while (j < b.checkpoints.length && (b.checkpoints[j]?.t ?? 0) < ca.t) j++;
    const cb = b.checkpoints[j];
    if (cb !== undefined && cb.t === ca.t) out.push([ca, cb]);
  }
  return out;
}

export function diagnose(a: RunRecord, b: RunRecord): Diagnosis {
  const notes: string[] = [];
  if (a.header.configId !== b.header.configId) {
    notes.push(`the runs use different SimConfigs (${a.header.configId} vs ${b.header.configId}); their hashes are not comparable`);
    return { verdict: 'incompatible', compared: 0, notes };
  }
  if (!a.complete) notes.push('record A has no end line (the run was cut short); only its written checkpoints are compared');
  if (!b.complete) notes.push('record B has no end line (the run was cut short); only its written checkpoints are compared');
  const common = commonCheckpoints(a, b);
  if (common.length === 0) {
    notes.push('the records have no checkpoint time in common');
    return { verdict: 'insufficient', compared: 0, notes };
  }
  if (common.length < Math.max(a.checkpoints.length, b.checkpoints.length)) {
    notes.push(`only ${common.length} checkpoint times are in both records (A has ${a.checkpoints.length}, B ${b.checkpoints.length})`);
  }
  const i = common.findIndex(([x, y]) => x.global !== y.global);
  if (i < 0) {
    const last = common[common.length - 1]?.[0].t ?? 0;
    // Equal where both have data is not "identical": both records must be complete, end at their
    // requested time, and hold every game-minute checkpoint up to it (the run-record contract), or
    // part of the runs was never compared.
    const gaps: string[] = [];
    if (!a.complete || !b.complete) gaps.push('a record was cut short');
    if (common.length !== a.checkpoints.length || common.length !== b.checkpoints.length) gaps.push('the records cover different checkpoint times');
    if (a.complete && b.complete && a.end !== b.end) gaps.push(`the runs end at different times (${a.end ?? '?'} vs ${b.end ?? '?'})`);
    for (const [label, r] of [['A', a], ['B', b]] as const) {
      if (r.complete && r.end !== r.header.until) gaps.push(`record ${label} ends at ${r.end ?? '?'}, before its requested end ${r.header.until}`);
      const missing = missingMinutes(r);
      if (missing.length > 0) gaps.push(`record ${label} lacks ${missing.length} minute checkpoint(s) up to its requested end (first: t=${missing[0] ?? '?'})`);
    }
    if (gaps.length === 0) {
      notes.push(`all ${common.length} checkpoints are equal, up to t=${last}`);
      return { verdict: 'identical', compared: common.length, notes };
    }
    notes.push(`all ${common.length} common checkpoints are equal, up to t=${last}, but ${gaps.join('; ')}: the rest of the runs was not compared, so they are not shown to be identical`);
    return { verdict: 'insufficient', compared: common.length, notes };
  }
  const [ea, eb] = common[i] as [Checkpoint, Checkpoint];
  const lastEqual = i > 0 ? common[i - 1]?.[0].t : undefined;
  if (lastEqual === undefined) notes.push('the runs already differ at the first common checkpoint');
  const reconverged = common.slice(i + 1).find(([x, y]) => x.global === y.global);
  if (reconverged !== undefined) notes.push(`the hashes are equal again at t=${reconverged[0].t}: the difference is not persistent (bisection assumes it is)`);
  // Detail: the earliest divergent pair, or the first later divergent pair with more detail.
  let best: [Checkpoint, Checkpoint] = [ea, eb];
  const rank = (p: [Checkpoint, Checkpoint]): number => Math.min(detailRank(p[0]), detailRank(p[1]));
  if (rank(best) < 3) {
    const richer = common.slice(i + 1).find((p) => p[0].global !== p[1].global && rank(p) > rank(best));
    if (richer !== undefined) {
      notes.push(`store/column detail comes from t=${richer[0].t}, the first later divergent checkpoint with more detail; by then the difference may have spread`);
      best = richer;
    }
  }
  const loc = localise(best[0], best[1]);
  const lim = limits(loc);
  if (lim !== undefined) notes.push(lim);
  return {
    verdict: loc.level === 'global' ? 'insufficient' : 'divergent',
    compared: common.length,
    earliest: { t: ea.t, a: ea.global, b: eb.global },
    ...(lastEqual === undefined ? {} : { lastEqual }),
    localisation: loc,
    notes,
  };
}

/** Game-minute checkpoint times the run-record contract requires (minute 1 … `until`) that `r` lacks. */
export function missingMinutes(r: RunRecord): number[] {
  const have = new Set(r.checkpoints.map((c) => c.t));
  const out: number[] = [];
  for (let t = MINUTE_MS; t <= r.header.until; t += MINUTE_MS) if (!have.has(t)) out.push(t);
  return out;
}

const MINUTE_MS = 60_000;

/** What the data cannot show at the localised level, if anything. */
function limits(l: Localisation): string | undefined {
  switch (l.level) {
    case 'column':
      return undefined;
    case 'store':
      return 'per-column hashes were not recorded: record with --detail columns (or bisect with probes) to name the column';
    case 'domain':
      return l.stores === undefined
        ? 'per-store hashes were not recorded: record with --detail stores or columns (or bisect with probes) to name the store and column'
        : 'the differing domain has no differing store: the difference is in domain state outside stores';
    case 'host':
      return 'every domain hash is equal; only host state differs (scheduler, messages, commands, clock or extra chunks)';
    case 'global':
      return l.contributors === undefined
        ? 'the global hashes differ but every domain hash is equal and host contributor hashes were not recorded: record with --detail stores or columns'
        : 'the global hashes differ but no recorded component does';
  }
}
