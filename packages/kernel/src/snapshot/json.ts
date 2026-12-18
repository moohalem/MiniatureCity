/**
 * Canonical JSON for snapshot headers and manifests: object keys sorted by UTF-16 code units, no
 * whitespace, numbers in their shortest round-trip form (ECMAScript `JSON.stringify`, which is
 * specified exactly), so equal values always give equal bytes. Values are restricted to JSON-plain
 * data: null, booleans, finite numbers, strings, arrays and plain objects, nested at most
 * `MAX_JSON_DEPTH` levels. `-0` is written as `0` by `JSON.stringify`, so it is rejected rather than
 * silently changed.
 */
import { canonicalJson } from '../commands/command.js';
import { SnapshotFault, type JsonValue } from './format.js';
import { utf8Decode, utf8Encode } from './bytes.js';

export const MAX_JSON_DEPTH = 32;

/** Throws `SnapshotFault('malformed')` unless `v` is JSON-plain (see the module comment). */
export function checkJson(v: unknown, path = '$', depth = 0): asserts v is JsonValue {
  const bad = (m: string): never => {
    throw new SnapshotFault('malformed', `${path}: ${m}`);
  };
  if (depth > MAX_JSON_DEPTH) bad(`nested deeper than ${MAX_JSON_DEPTH}`);
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || Object.is(v, -0)) bad(`number ${String(v)} has no exact JSON form`);
    return;
  }
  if (Array.isArray(v)) {
    v.forEach((x, i) => checkJson(x, `${path}[${i}]`, depth + 1));
    return;
  }
  if (typeof v === 'object') {
    const p: unknown = Object.getPrototypeOf(v);
    if (p !== Object.prototype && p !== null) bad('not a plain object');
    for (const k of Object.keys(v)) checkJson((v as Record<string, unknown>)[k], `${path}.${k}`, depth + 1);
    return;
  }
  bad(`unsupported value (${typeof v})`);
}

/** Canonical JSON text of a JSON-plain value (validated first). */
export function canonicalJsonText(v: unknown): string {
  checkJson(v);
  return canonicalJson(v);
}

/** UTF-8 bytes of the canonical JSON of `v`. */
export function encodeCanonicalJson(v: unknown): Uint8Array {
  return utf8Encode(canonicalJsonText(v));
}

/**
 * Parses canonical JSON bytes. Rejects (`malformed`) invalid UTF-8, invalid JSON, and any text that
 * is not exactly the canonical form of what it parses to (whitespace, key order, duplicate keys,
 * number spellings), so every accepted value has exactly one byte form.
 */
export function decodeCanonicalJson(bytes: Uint8Array, what: string): JsonValue {
  const text = utf8Decode(bytes, what);
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new SnapshotFault('malformed', `${what}: not valid JSON`);
  }
  checkJson(v, what);
  if (canonicalJson(v) !== text) throw new SnapshotFault('malformed', `${what}: not in canonical form`);
  return v;
}
