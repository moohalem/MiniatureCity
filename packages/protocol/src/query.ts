/**
 * Inspection queries (ARCHITECTURE.md §9, SIMULATION_DESIGN.md §2.2 and §11). A client asks with a
 * `QueryRequest`; the host answers between instants with one `QueryResponse` carrying the same
 * `id`. Queries are read-only: never stamped, logged or hashed, and they work while paused.
 * Query kinds are dotted names owned by the package that answers them (none are defined here);
 * each handler validates its own `args`.
 *
 * Versioning: every envelope carries `v` = `PROTOCOL_VERSION`. A receiver answers a request with
 * another `v` with an `unsupported-version` error response (using the request's `id` if it is a
 * u32, otherwise 0) instead of guessing.
 */
import { ok, requireRange, type JsonValue, type Result } from '@cityscape/kernel';
import { copyJson, DOTTED_NAME_PATTERN, extraKeys, fail, isName, isPlainObject, isU32, PROTOCOL_VERSION, type ProtocolError } from './common.js';

export type QueryArgs = { readonly [key: string]: JsonValue };

export type QueryRequest = {
  readonly v: typeof PROTOCOL_VERSION;
  /** u32 chosen by the client; echoed in the response. */
  readonly id: number;
  /** Dotted name, e.g. `facility.info`. */
  readonly kind: string;
  readonly args: QueryArgs;
};

export type QueryErrorCode = 'unsupported-version' | 'unknown-kind' | 'bad-args' | 'not-found' | 'failed';
export const QUERY_ERROR_CODES: readonly QueryErrorCode[] = Object.freeze(['unsupported-version', 'unknown-kind', 'bad-args', 'not-found', 'failed']);

export type QueryResponse =
  | { readonly v: typeof PROTOCOL_VERSION; readonly id: number; readonly ok: true; readonly result: JsonValue }
  | { readonly v: typeof PROTOCOL_VERSION; readonly id: number; readonly ok: false; readonly error: { readonly code: QueryErrorCode; readonly message: string } };

function envelope(value: unknown, fields: readonly string[]): Result<Record<string, unknown>, ProtocolError> {
  if (!isPlainObject(value)) return fail('bad-shape', '$', 'envelope must be a plain object');
  if (value['v'] !== PROTOCOL_VERSION) return fail('unsupported-version', '$.v', `protocol version ${String(value['v'])} is not supported (expected ${PROTOCOL_VERSION})`);
  const extra = extraKeys(value, fields);
  if (extra.length > 0) return fail('bad-shape', '$', `unknown field(s): ${extra.join(', ')}`);
  if (!isU32(value['id'])) return fail('bad-value', '$.id', 'id must be a u32');
  return ok(value);
}

/**
 * Validates a request. `kinds` is the closed list of query kinds the receiver answers; throws
 * `KernelError('range')` if one of them is not a dotted name.
 */
export function validateQueryRequest(value: unknown, kinds: readonly string[]): Result<QueryRequest, ProtocolError> {
  requireRange(Array.isArray(kinds), 'kinds must be an array');
  for (const k of kinds) requireRange(isName(k, DOTTED_NAME_PATTERN), `invalid query kind: '${String(k)}'`);
  const e = envelope(value, ['v', 'id', 'kind', 'args']);
  if (!e.ok) return e;
  const o = e.value;
  const kind = o['kind'];
  if (typeof kind !== 'string') return fail('bad-shape', '$.kind', 'kind must be a string');
  if (!kinds.includes(kind)) return fail('unknown-kind', '$.kind', `unknown query kind: ${JSON.stringify(kind)}`);
  if (!isPlainObject(o['args'])) return fail('bad-shape', '$.args', 'args must be a plain object');
  const args = copyJson(o['args'], '$.args');
  if (!args.ok) return args;
  return ok(Object.freeze({ v: PROTOCOL_VERSION, id: o['id'] as number, kind, args: args.value as QueryArgs }));
}

/** Validates a response. */
export function validateQueryResponse(value: unknown): Result<QueryResponse, ProtocolError> {
  if (isPlainObject(value) && value['ok'] === false) {
    const e = envelope(value, ['v', 'id', 'ok', 'error']);
    if (!e.ok) return e;
    const error = e.value['error'];
    if (!isPlainObject(error)) return fail('bad-shape', '$.error', 'error must be a plain object');
    const extra = extraKeys(error, ['code', 'message']);
    if (extra.length > 0) return fail('bad-shape', '$.error', `unknown field(s): ${extra.join(', ')}`);
    const { code, message } = error;
    if (typeof code !== 'string' || !(QUERY_ERROR_CODES as readonly string[]).includes(code)) return fail('unknown-kind', '$.error.code', `unknown error code: ${String(code)}`);
    if (typeof message !== 'string') return fail('bad-shape', '$.error.message', 'message must be a string');
    return ok(Object.freeze({ v: PROTOCOL_VERSION, id: e.value['id'] as number, ok: false, error: Object.freeze({ code: code as QueryErrorCode, message }) }));
  }
  const e = envelope(value, ['v', 'id', 'ok', 'result']);
  if (!e.ok) return e;
  if (e.value['ok'] !== true) return fail('bad-shape', '$.ok', 'ok must be true or false');
  if (!Object.hasOwn(e.value, 'result')) return fail('bad-shape', '$.result', 'result is missing');
  const result = copyJson(e.value['result'], '$.result');
  if (!result.ok) return result;
  return ok(Object.freeze({ v: PROTOCOL_VERSION, id: e.value['id'] as number, ok: true, result: result.value }));
}
