/**
 * Bisection by game time (SIMULATION §7.4): between the last equal and the first divergent
 * checkpoint, re-run both sides with probes and narrow down to the first instant whose state
 * differs. Each round probes up to `fanout` times per side in one run (a k-ary search), so a
 * one-minute window needs about four rounds at fanout 15.
 *
 * Assumption (stated in the result): once the two states differ they stay different. Every
 * probe also re-checks the bounds, so a probe that does not reproduce its record is detected.
 */
import type { Checkpoint } from '@cityscape/sim-host';
import { localise, type Localisation } from './diagnose.js';

/** Hashes of one side at chosen game times (in increasing order). */
export interface Prober {
  readonly label: string;
  probe(times: readonly number[]): Promise<Checkpoint[]>;
}

export interface BisectResult {
  readonly status: 'found' | 'not-reproduced' | 'bad-probe';
  /** First game ms whose state differs (found). */
  readonly t?: number;
  /** Last probed game ms with equal state (found). */
  readonly lastEqual?: number;
  readonly localisation?: Localisation;
  readonly rounds: number;
  readonly probes: number;
  readonly message: string;
}

/** Evenly spread integer times strictly between lo and hi (at most k). */
export function between(lo: number, hi: number, k: number): number[] {
  const gap = hi - lo - 1;
  if (gap <= 0) return [];
  const n = Math.min(k, gap);
  const out: number[] = [];
  for (let i = 1; i <= n; i++) {
    const t = lo + Math.round((i * (hi - lo)) / (n + 1));
    if (t > lo && t < hi && t !== out[out.length - 1]) out.push(t);
  }
  return out;
}

/**
 * Finds the first differing instant in (lo, hi]. The caller believes the states are equal at `lo`
 * and differ at `hi` (from the records); `recorded` gives the recorded global hashes at those
 * times for each side, if known, to check the probes reproduce them.
 */
export async function bisectTime(
  a: Prober,
  b: Prober,
  lo: number,
  hi: number,
  opts: { fanout?: number; recorded?: { a: ReadonlyMap<number, number>; b: ReadonlyMap<number, number> }; loKnownEqual?: boolean } = {},
): Promise<BisectResult> {
  const fanout = opts.fanout ?? 15;
  let rounds = 0;
  let probes = 0;
  let detail: Localisation | undefined;
  let flicker = false;
  for (;;) {
    const mid = between(lo, hi, fanout);
    const times = [lo, ...mid, hi];
    rounds++;
    const [pa, pb] = await Promise.all([a.probe(times), b.probe(times)]);
    probes += 2;
    for (const [side, cps] of [[a, pa], [b, pb]] as const) {
      if (cps.length !== times.length || cps.some((c, i) => c.t !== times[i])) {
        return { status: 'bad-probe', rounds, probes, message: `${side.label}: the probe returned ${cps.length} checkpoints for ${times.length} requested times` };
      }
    }
    if (rounds === 1 && opts.recorded !== undefined) {
      for (const [side, cps, rec] of [[a, pa, opts.recorded.a], [b, pb, opts.recorded.b]] as const) {
        for (const c of cps) {
          const r = rec.get(c.t);
          if (r !== undefined && r !== c.global) {
            return { status: 'bad-probe', rounds, probes, message: `${side.label}: the probe gives ${c.global} at t=${c.t} but the record says ${r}; the probe does not reproduce this record (different build, machine or arguments)` };
          }
        }
      }
    }
    const differs = times.map((_, i) => pa[i]?.global !== pb[i]?.global);
    if (differs[0] === true) {
      if (opts.loKnownEqual === false && rounds === 1) {
        return { status: 'found', t: lo, localisation: localise(pa[0] as Checkpoint, pb[0] as Checkpoint), rounds, probes, message: `the states already differ at t=${lo} (no earlier state to compare)` };
      }
      return { status: 'bad-probe', rounds, probes, message: `the probes already differ at t=${lo}, where the records are equal` };
    }
    if (differs[differs.length - 1] !== true) {
      return {
        status: 'not-reproduced',
        rounds,
        probes,
        message: `re-running both sides here gives equal states at t=${hi}, where the records differ: the divergence does not reproduce in this environment (it may depend on the machine, Node version or build)`,
      };
    }
    const k = differs.indexOf(true);
    const newHi = times[k] as number;
    const newLo = times[k - 1] as number;
    detail = localise(pa[k] as Checkpoint, pb[k] as Checkpoint);
    if (differs.slice(k).some((d) => !d)) flicker = true;
    if (newHi - newLo <= 1 || mid.length === 0) {
      return { status: 'found', t: newHi, lastEqual: newLo, localisation: detail, rounds, probes, message: `first differing state at t=${newHi} (equal at t=${newLo})${flicker ? '; some later probes were equal again, so the difference is not persistent' : ''}` };
    }
    lo = newLo;
    hi = newHi;
  }
}
