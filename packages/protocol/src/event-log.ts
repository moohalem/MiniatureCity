/**
 * Event-log records (SIMULATION_DESIGN.md §9): the feed for the UI timeline, notifications and
 * headless log files. Records are small and flat so they can be kept in ring buffers and streamed
 * as NDJSON. Kinds are dotted names owned by the domain that emits them (none are defined here).
 *
 * Versioning: a record has no version field of its own; it is versioned by `PROTOCOL_VERSION`,
 * which a log file or stream states once in its header (PR G and later).
 */
import { ok, type Result, type SimTime } from '@cityscape/kernel';
import { DOTTED_NAME_PATTERN, extraKeys, fail, isName, isPlainObject, isSafeNat, isU32, NAME_PATTERN, pathOf, type ProtocolError } from './common.js';

export const EVENT_LOG_LEVELS = Object.freeze(['city', 'domain', 'trace', 'debug'] as const);
export type EventLogLevel = (typeof EVENT_LOG_LEVELS)[number];

/** At most this many `data` fields per record ("small, flat"). */
export const MAX_EVENT_DATA_FIELDS = 16;
/** Longest string value in `data`, in UTF-16 code units. */
export const MAX_EVENT_STRING_LENGTH = 256;

export type EventLogRecord = {
  readonly time: SimTime;
  /** Emission order within the run (non-negative safe integer). */
  readonly seq: number;
  readonly level: EventLogLevel;
  /** Dotted name, e.g. `journey.disrupted`. */
  readonly kind: string;
  /** Handle (u32) of the entity the record is about. */
  readonly subject: number;
  readonly data: { readonly [field: string]: number | string };
};

const FIELDS = ['time', 'seq', 'level', 'kind', 'subject', 'data'] as const;

/** Validates a record (from a domain, a stream or a log file). Returns a frozen copy. */
export function validateEventLogRecord(value: unknown): Result<EventLogRecord, ProtocolError> {
  if (!isPlainObject(value)) return fail('bad-shape', '$', 'event-log record must be a plain object');
  const extra = extraKeys(value, FIELDS);
  if (extra.length > 0) return fail('bad-shape', '$', `unknown field(s): ${extra.join(', ')}`);
  const { time, seq, level, kind, subject, data } = value;
  if (!isSafeNat(time)) return fail('bad-value', '$.time', 'time must be a non-negative safe integer (SimTime)');
  if (!isSafeNat(seq)) return fail('bad-value', '$.seq', 'seq must be a non-negative safe integer');
  if (typeof level !== 'string') return fail('bad-shape', '$.level', 'level must be a string');
  if (!(EVENT_LOG_LEVELS as readonly string[]).includes(level)) return fail('unknown-kind', '$.level', `unknown level: ${JSON.stringify(level)}`);
  if (typeof kind !== 'string') return fail('bad-shape', '$.kind', 'kind must be a string');
  if (!isName(kind, DOTTED_NAME_PATTERN)) return fail('bad-value', '$.kind', `invalid kind: ${JSON.stringify(kind)}`);
  if (!isU32(subject)) return fail('bad-value', '$.subject', 'subject must be a u32 handle');
  if (!isPlainObject(data)) return fail('bad-shape', '$.data', 'data must be a plain object');
  const keys = Object.keys(data);
  if (keys.length > MAX_EVENT_DATA_FIELDS) return fail('bad-value', '$.data', `data has more than ${MAX_EVENT_DATA_FIELDS} fields`);
  const out: Record<string, number | string> = {};
  for (const k of keys) {
    const p = pathOf('$.data', k);
    if (!isName(k, NAME_PATTERN)) return fail('bad-value', p, `invalid field name: ${JSON.stringify(k)}`);
    const v = data[k];
    if (typeof v === 'number') {
      if (!Number.isFinite(v) || Object.is(v, -0)) return fail('bad-value', p, `number ${String(v)} has no exact JSON form`);
    } else if (typeof v === 'string') {
      if (v.length > MAX_EVENT_STRING_LENGTH) return fail('bad-value', p, `string longer than ${MAX_EVENT_STRING_LENGTH}`);
    } else return fail('bad-shape', p, 'data values must be numbers or strings (flat)');
    out[k] = v;
  }
  return ok(Object.freeze({ time: time as SimTime, seq, level: level as EventLogLevel, kind, subject, data: Object.freeze(out) }));
}
