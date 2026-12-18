/**
 * Builds run records (sim-host `run-record.ts`) and compares hash trails. Shared by `run`, `probe`
 * and `verify`.
 */
import {
  detailCheckpoint,
  minuteCheckpoint,
  recordLine,
  RUN_RECORD_FORMAT,
  RUN_RECORD_KIND,
  type Checkpoint,
  type DetailLevel,
  type MinuteRecord,
  type RunRecordHeader,
  type SimConfig,
  type Simulation,
} from '@cityscape/sim-host';

export const PRODUCER = 'cityscape-headless/phase-0';

export function recordHeader(o: { config: SimConfig; configId: number; until: number; detail: DetailLevel; detailEvery: number; reproduce: readonly string[] }): RunRecordHeader {
  return {
    kind: RUN_RECORD_KIND,
    format: RUN_RECORD_FORMAT,
    config: o.config as unknown as RunRecordHeader['config'],
    configId: o.configId,
    until: o.until,
    detail: o.detail,
    detailEvery: o.detailEvery,
    reproduce: o.reproduce,
    producer: PRODUCER,
  };
}

/** Collects one checkpoint per game minute (detailed every `detailEvery` minutes). */
export class TrailRecorder {
  readonly checkpoints: Checkpoint[] = [];
  readonly #detail: DetailLevel;
  readonly #every: number;
  #minutes = 0;

  constructor(detail: DetailLevel = 'domains', detailEvery = 1) {
    this.#detail = detail;
    this.#every = detailEvery;
  }

  readonly onMinute = (r: MinuteRecord, sim: Simulation): void => {
    this.#minutes += 1;
    const detailed = this.#detail !== 'domains' && this.#minutes % this.#every === 0;
    this.checkpoints.push(detailed ? detailCheckpoint(sim.hashDetail(), this.#detail) : minuteCheckpoint(r));
  };
}

/** The NDJSON text of a complete record. */
export function recordText(header: RunRecordHeader, checkpoints: readonly Checkpoint[], endTime: number): string {
  let s = recordLine(header);
  for (const c of checkpoints) s += recordLine(c);
  return s + recordLine({ end: { t: endTime, checkpoints: checkpoints.length } });
}

export const hex = (h: number): string => (h >>> 0).toString(16).padStart(8, '0');

/** `d<day> hh:mm:ss.mmm` for a game time (day 1 starts at 0). */
export function clock(t: number): string {
  const day = Math.floor(t / 86_400_000) + 1;
  const ms = t % 86_400_000;
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  return `d${day} ${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
}

export interface TrailDivergence {
  /** Game time of the first checkpoint whose hashes differ (or that only one trail has). */
  readonly t: number;
  readonly expected: number | undefined;
  readonly actual: number | undefined;
  /** Domains whose hashes differ at `t` (empty: only host contributors differ, or a trail ended). */
  readonly domains: readonly string[];
  /** Last checkpoint time where both trails were equal (-1: none). */
  readonly lastEqual: number;
}

/** First difference between two minute trails, or undefined when they are identical. */
export function compareTrails(expected: readonly Checkpoint[], actual: readonly Checkpoint[]): TrailDivergence | undefined {
  let lastEqual = -1;
  const n = Math.max(expected.length, actual.length);
  for (let i = 0; i < n; i++) {
    const a = expected[i];
    const b = actual[i];
    if (a !== undefined && b !== undefined && a.t === b.t && a.global === b.global) {
      lastEqual = a.t;
      continue;
    }
    const t = a !== undefined && b !== undefined ? Math.min(a.t, b.t) : (a ?? b)?.t ?? 0;
    const domains = a !== undefined && b !== undefined && a.t === b.t ? Object.keys({ ...a.domains, ...b.domains }).filter((d) => a.domains[d] !== b.domains[d]) : [];
    return { t, expected: a?.t === t ? a.global : undefined, actual: b?.t === t ? b.global : undefined, domains, lastEqual };
  }
  return undefined;
}
