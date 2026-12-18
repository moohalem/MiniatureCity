/**
 * Run records (SIMULATION §7.4, PHASE_0_PLAN T7.1/T7.2): the hash history of one run as NDJSON, so
 * two runs made in different processes, builds or machines can be compared afterwards by
 * `tools/determinism-diff`. Pure data and parsing: no file or process access.
 *
 * ```
 * {"kind":"cityscape.run-record","format":1,"config":{…},"configId":…,"until":…,"detail":"columns","detailEvery":60,"reproduce":[…],"producer":"…"}
 * {"t":60000,"global":123,"domains":{"toy":456}}
 * {"t":3600000,"global":…,"domains":{…},"contributors":{"scheduler":…},"stores":{"toy/toyAgent":{"hash":…,"segments":{"counter":…}}}}
 * {"end":{"t":7200000,"checkpoints":120}}
 * ```
 *
 * - One checkpoint per game minute (the minute hash, D4), in strictly increasing `t`. A checkpoint
 *   is the state after the whole instant `t`, the same state `advanceTo(t)` leaves.
 * - `detail` says how much the detailed checkpoints carry (every `detailEvery` minutes):
 *   `domains` (global + per-domain only), `stores` (+ contributors and per-store hashes) or
 *   `columns` (+ per-segment hashes). Other checkpoints carry global + per-domain hashes.
 * - `reproduce` is the argument list that reproduces the run with the producing CLI (its `probe`
 *   command accepts it), so a diff tool can re-run either side to bisect within a minute.
 * - The `end` line marks a complete record; a record without it was cut short.
 */
import { err, ok, type JsonValue, type Result } from '@cityscape/kernel';
import type { HashDetail, MinuteRecord } from './simulation.js';

export const RUN_RECORD_KIND = 'cityscape.run-record';
export const RUN_RECORD_FORMAT = 1;

export type DetailLevel = 'domains' | 'stores' | 'columns';
export const DETAIL_LEVELS: readonly DetailLevel[] = ['domains', 'stores', 'columns'];

export interface RunRecordHeader {
  readonly kind: typeof RUN_RECORD_KIND;
  readonly format: typeof RUN_RECORD_FORMAT;
  /** The run's `SimConfig` (canonical JSON value). */
  readonly config: JsonValue;
  /** `simConfigIdentity(config)`: records with different ids are not comparable. */
  readonly configId: number;
  /** Game ms the run was asked to reach. */
  readonly until: number;
  readonly detail: DetailLevel;
  /** Detailed checkpoints every this many minutes (≥ 1). */
  readonly detailEvery: number;
  /** Arguments that reproduce the run with the producing CLI. */
  readonly reproduce: readonly string[];
  /** Free text naming the producer (CLI name and version). */
  readonly producer: string;
}

export interface StoreCheckpoint {
  readonly hash: number;
  /** Segment name → hash (present at `columns` detail). */
  readonly segments?: Readonly<Record<string, number>>;
}

export interface Checkpoint {
  readonly t: number;
  readonly global: number;
  readonly domains: Readonly<Record<string, number>>;
  readonly contributors?: Readonly<Record<string, number>>;
  /** `domain/store` → hashes (present at `stores` and `columns` detail). */
  readonly stores?: Readonly<Record<string, StoreCheckpoint>>;
}

export interface RunRecord {
  readonly header: RunRecordHeader;
  readonly checkpoints: readonly Checkpoint[];
  /** The `end` line was present (the run finished writing). */
  readonly complete: boolean;
  /** Game time in the `end` line (undefined when not complete). */
  readonly end?: number;
}

export interface RunRecordError {
  /** 1-based line number (0: the whole input). */
  readonly line: number;
  readonly message: string;
}

/** A store's key in `Checkpoint.stores`. */
export const storeKey = (domain: string, store: string): string => `${domain}/${store}`;

/** A minute checkpoint with global and per-domain hashes only. */
export function minuteCheckpoint(r: MinuteRecord): Checkpoint {
  const domains: Record<string, number> = {};
  for (const [name, hash] of r.perDomain.entries()) domains[name] = hash;
  return { t: r.time, global: r.hash, domains };
}

/** A checkpoint from a `HashDetail` at the given detail level. */
export function detailCheckpoint(d: HashDetail, level: DetailLevel): Checkpoint {
  const domains: Record<string, number> = {};
  for (const x of d.domains) domains[x.name] = x.hash;
  if (level === 'domains') return { t: d.time, global: d.global, domains };
  const contributors: Record<string, number> = {};
  for (const c of d.contributors) contributors[c.name] = c.hash;
  const stores: Record<string, StoreCheckpoint> = {};
  for (const s of d.stores) {
    if (level === 'columns') {
      const segments: Record<string, number> = {};
      for (const g of s.segments) segments[g.name] = g.hash;
      stores[storeKey(s.domain, s.store)] = { hash: s.hash, segments };
    } else {
      stores[storeKey(s.domain, s.store)] = { hash: s.hash };
    }
  }
  return { t: d.time, global: d.global, domains, contributors, stores };
}

/** One NDJSON line (with the trailing newline). */
export const recordLine = (v: RunRecordHeader | Checkpoint | { readonly end: { readonly t: number; readonly checkpoints: number } }): string => `${JSON.stringify(v)}\n`;

const isU32 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function hashMap(v: unknown, what: string): Result<Record<string, number>, string> {
  if (!isObject(v)) return err(`${what} must be an object`);
  for (const [k, h] of Object.entries(v)) if (!isU32(h)) return err(`${what}.${k} must be a u32 hash`);
  return ok(v as Record<string, number>);
}

function parseHeader(v: unknown): Result<RunRecordHeader, string> {
  if (!isObject(v)) return err('header must be an object');
  if (v['kind'] !== RUN_RECORD_KIND) return err(`not a run record (kind must be '${RUN_RECORD_KIND}')`);
  if (v['format'] !== RUN_RECORD_FORMAT) return err(`unsupported run-record format ${JSON.stringify(v['format'])} (this reader knows ${RUN_RECORD_FORMAT})`);
  if (!isObject(v['config'])) return err('header.config must be an object');
  if (!isU32(v['configId'])) return err('header.configId must be a u32');
  if (!isTime(v['until'])) return err('header.until must be a non-negative safe integer');
  if (!DETAIL_LEVELS.includes(v['detail'] as DetailLevel)) return err(`header.detail must be one of ${DETAIL_LEVELS.join(', ')}`);
  const every = v['detailEvery'];
  if (typeof every !== 'number' || !Number.isSafeInteger(every) || every < 1) return err('header.detailEvery must be a positive integer');
  const rep = v['reproduce'];
  if (!Array.isArray(rep) || !rep.every((a) => typeof a === 'string')) return err('header.reproduce must be an array of strings');
  if (typeof v['producer'] !== 'string') return err('header.producer must be a string');
  return ok(v as unknown as RunRecordHeader);
}

function parseCheckpoint(v: Record<string, unknown>): Result<Checkpoint, string> {
  if (!isTime(v['t'])) return err('t must be a non-negative safe integer');
  if (!isU32(v['global'])) return err('global must be a u32 hash');
  const d = hashMap(v['domains'], 'domains');
  if (!d.ok) return d;
  if (v['contributors'] !== undefined) {
    const c = hashMap(v['contributors'], 'contributors');
    if (!c.ok) return c;
  }
  if (v['stores'] !== undefined) {
    const stores = v['stores'];
    if (!isObject(stores)) return err('stores must be an object');
    for (const [k, s] of Object.entries(stores)) {
      if (!isObject(s) || !isU32(s['hash'])) return err(`stores.${k}.hash must be a u32 hash`);
      if (s['segments'] !== undefined) {
        const g = hashMap(s['segments'], `stores.${k}.segments`);
        if (!g.ok) return g;
      }
    }
  }
  return ok(v as unknown as Checkpoint);
}

/** Parses an NDJSON run record. Never throws for bad input. */
export function parseRunRecord(text: string): Result<RunRecord, RunRecordError> {
  if (typeof text !== 'string') return err({ line: 0, message: 'run record must be a string' });
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  if (lines.length === 0) return err({ line: 0, message: 'run record is empty' });
  let header: RunRecordHeader | undefined;
  const checkpoints: Checkpoint[] = [];
  let complete = false;
  let end: number | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = i + 1;
    let v: unknown;
    try {
      v = JSON.parse(lines[i] ?? '');
    } catch {
      return err({ line, message: 'not valid JSON' });
    }
    if (header === undefined) {
      const h = parseHeader(v);
      if (!h.ok) return err({ line, message: h.error });
      header = h.value;
      continue;
    }
    if (complete) return err({ line, message: 'nothing may follow the end line' });
    if (!isObject(v)) return err({ line, message: 'line must be an object' });
    if (v['end'] !== undefined) {
      const e = v['end'];
      if (!isObject(e) || !isTime(e['t']) || e['checkpoints'] !== checkpoints.length) {
        return err({ line, message: `end line must be {"t":…,"checkpoints":${checkpoints.length}}` });
      }
      complete = true;
      end = e['t'];
      continue;
    }
    const c = parseCheckpoint(v);
    if (!c.ok) return err({ line, message: c.error });
    const prev = checkpoints[checkpoints.length - 1];
    if (prev !== undefined && c.value.t <= prev.t) return err({ line, message: `checkpoint times must increase (t ${c.value.t} after ${prev.t})` });
    checkpoints.push(c.value);
  }
  if (header === undefined) return err({ line: 0, message: 'run record has no header' });
  return ok({ header, checkpoints, complete, ...(end === undefined ? {} : { end }) });
}
