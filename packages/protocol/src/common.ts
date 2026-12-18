/**
 * Shared rules of the sim ↔ client protocol (ARCHITECTURE.md §9).
 *
 * Every message shape in this package is a plain value: `null`, booleans, finite numbers, strings,
 * arrays and plain objects of those (frames add `ArrayBuffer`s, which are transferred). No
 * functions, class instances, `Map`/`Set`, `undefined` fields or hidden state, so each survives
 * `structuredClone`/`postMessage` unchanged. Shapes are `type` aliases (not interfaces) so the
 * compiler can check them against `JsonValue`.
 *
 * Validation boundary: the receiving side validates every value that crosses the worker boundary
 * or comes from a file (`validateCommand`, `readFrameHeader`, `validateQueryRequest`,
 * `validateQueryResponse`, `validateEventLogRecord`). Validators never throw for bad input: they
 * return `Result<T, ProtocolError>` with a JSON path, and on success a frozen copy that later
 * changes to the input cannot alter. They throw `KernelError('range')` only for caller mistakes
 * (bad arguments that are not the untrusted value).
 */
import { err, ok, type Err, type JsonValue, type Result } from '@cityscape/kernel';

/** Version of the message shapes in this package (commands, queries, event-log records). */
export const PROTOCOL_VERSION = 1;

export type ProtocolErrorCode =
  /** Wrong type, missing or unknown field. */
  | 'bad-shape'
  /** A discriminant (`k`, query `kind`, `level`) outside the closed set. */
  | 'unknown-kind'
  /** Right type, value out of range (limits, patterns, non-finite numbers, `-0`). */
  | 'bad-value'
  /** A version this reader does not understand. */
  | 'unsupported-version';

export type ProtocolError = {
  readonly code: ProtocolErrorCode;
  /** JSON path of the offending value, `$` for the whole value. */
  readonly path: string;
  readonly message: string;
};

/** Identifier rule shared with kernel, contracts and data (`name`, `slot`-free keys). */
export const NAME_PATTERN = /^[a-z][A-Za-z0-9_]*$/;
/** Dotted names: `journey.disrupted`, `facility.info`. */
export const DOTTED_NAME_PATTERN = /^[a-z][A-Za-z0-9_]*(?:\.[a-z][A-Za-z0-9_]*)*$/;
export const MAX_NAME_LENGTH = 64;

export function fail(code: ProtocolErrorCode, path: string, message: string): Err<ProtocolError> {
  return err(Object.freeze({ code, path, message }));
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const p: unknown = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

export const isU32 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff;
export const isU16 = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff;
export const isSafeNat = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const isName = (v: unknown, pattern: RegExp): v is string => typeof v === 'string' && v.length <= MAX_NAME_LENGTH && pattern.test(v);

/** Keys of `o` that are not in `allowed`, sorted. */
export function extraKeys(o: Record<string, unknown>, allowed: readonly string[]): string[] {
  return Object.keys(o)
    .filter((k) => !allowed.includes(k))
    .sort();
}

/** Path of `key` under `base` (`$.a`, `$["b c"]`). */
export function pathOf(base: string, key: string | number): string {
  return typeof key === 'number' ? `${base}[${key}]` : /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? `${base}.${key}` : `${base}[${JSON.stringify(key)}]`;
}

/**
 * First value inside `v` that has no exact JSON form (`-0`, non-finite numbers), as a path; or
 * undefined. Canonical JSON writes `-0` as `0`, so a command or record holding it would differ
 * between a live run and its replay (plan §9.3 F11).
 */
export function inexactJson(v: unknown, path = '$'): string | undefined {
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? undefined : path;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const p = inexactJson(v[i], pathOf(path, i));
      if (p !== undefined) return p;
    }
    return undefined;
  }
  if (typeof v === 'object' && v !== null) {
    for (const k of Object.keys(v)) {
      const p = inexactJson((v as Record<string, unknown>)[k], pathOf(path, k));
      if (p !== undefined) return p;
    }
  }
  return undefined;
}

/** Deepest nesting accepted in query arguments and results. */
export const MAX_JSON_DEPTH = 16;

/**
 * Frozen deep copy of a JSON-plain value: `null`, booleans, finite numbers other than `-0`,
 * strings, arrays and plain objects, nested at most `MAX_JSON_DEPTH` levels.
 */
export function copyJson(v: unknown, path: string, depth = 0): Result<JsonValue, ProtocolError> {
  if (depth > MAX_JSON_DEPTH) return fail('bad-value', path, `nested deeper than ${MAX_JSON_DEPTH} levels`);
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return ok(v);
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? ok(v) : fail('bad-value', path, `number ${String(v)} has no exact JSON form`);
  if (Array.isArray(v)) {
    const out: JsonValue[] = [];
    for (let i = 0; i < v.length; i++) {
      const c = copyJson(v[i], pathOf(path, i), depth + 1);
      if (!c.ok) return c;
      out.push(c.value);
    }
    return ok(Object.freeze(out));
  }
  if (isPlainObject(v)) {
    const out: Record<string, JsonValue> = {};
    for (const k of Object.keys(v)) {
      if (k === '__proto__') return fail('bad-value', pathOf(path, k), 'key "__proto__" is not allowed');
      const c = copyJson(v[k], pathOf(path, k), depth + 1);
      if (!c.ok) return c;
      out[k] = c.value;
    }
    return ok(Object.freeze(out));
  }
  return fail('bad-shape', path, `not a JSON value (${typeof v})`);
}
