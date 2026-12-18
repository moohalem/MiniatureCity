/**
 * Worker channel (ARCHITECTURE.md §9, ADR-003; plan §9.7 J1): the envelopes that carry commands,
 * queries, frames and errors between the browser main thread and the simulation worker. Every
 * envelope has `v` = `PROTOCOL_VERSION` and a discriminant `t`. The payloads are the shapes defined
 * elsewhere in this package (`ClientCommand`, `QueryRequest`, `QueryResponse`, frame header):
 * the channel only wraps them, and each receiver still validates the payload with its own
 * validator (`validateCommand` needs the receiver's command kinds, `validateQueryRequest` its
 * query kinds).
 *
 * Main thread → worker:
 * - `command`: one client command, answered by exactly one `command-result` with the same `id`.
 * - `query`: one query request, answered by exactly one `query-result` (the request's own `id`).
 * - `shutdown`: stop the simulation; the worker answers `closed` and posts nothing after it.
 *
 * Worker → main thread:
 * - `ready`: sent once, before any frame; names what the worker accepts.
 * - `frame`: one frame (`ArrayBuffer`, transferred), starting with a frame header.
 * - `command-result`, `query-result`: answers.
 * - `error`: a problem the worker reports; `fatal` means the simulation stopped (no more frames,
 *   commands are refused with `stopped`).
 * - `closed`: answer to `shutdown`; the last message.
 */
import { ok, type JsonValue, type Result } from '@cityscape/kernel';
import { SPEED_PRESETS, type SpeedPreset } from './commands.js';
import { copyJson, DOTTED_NAME_PATTERN, extraKeys, fail, isName, isPlainObject, isU32, PROTOCOL_VERSION, type ProtocolError } from './common.js';
import { FRAME_HEADER_BYTES, readFrameHeader, type FrameHeader } from './frame.js';
import { validateQueryResponse, type QueryResponse } from './query.js';

type V = typeof PROTOCOL_VERSION;

export type CommandEnvelope = { readonly v: V; readonly t: 'command'; readonly id: number; readonly command: JsonValue };
export type QueryEnvelope = { readonly v: V; readonly t: 'query'; readonly request: JsonValue };
export type ShutdownEnvelope = { readonly v: V; readonly t: 'shutdown' };
export type ToWorker = CommandEnvelope | QueryEnvelope | ShutdownEnvelope;

export type ReadyEnvelope = {
  readonly v: V;
  readonly t: 'ready';
  /** `simConfigIdentity` of the running simulation. */
  readonly configId: number;
  /** Command kinds the worker accepts (host and domain kinds). */
  readonly commandKinds: readonly string[];
  /** Query kinds the worker answers. */
  readonly queryKinds: readonly string[];
  readonly speed: SpeedPreset;
  readonly paused: boolean;
};
export type FrameEnvelope = { readonly v: V; readonly t: 'frame'; readonly frame: ArrayBuffer };
/** The error of a refused command: a `ProtocolError`, a host error or `stopped`. */
export type ChannelCommandError = { readonly code: string; readonly path: string; readonly message: string };
export type CommandResultEnvelope =
  | { readonly v: V; readonly t: 'command-result'; readonly id: number; readonly ok: true; readonly outcome: JsonValue }
  | { readonly v: V; readonly t: 'command-result'; readonly id: number; readonly ok: false; readonly error: ChannelCommandError };
export type QueryResultEnvelope = { readonly v: V; readonly t: 'query-result'; readonly response: QueryResponse };
export type ErrorEnvelope = { readonly v: V; readonly t: 'error'; readonly fatal: boolean; readonly message: string };
export type ClosedEnvelope = { readonly v: V; readonly t: 'closed' };
export type FromWorker = ReadyEnvelope | FrameEnvelope | CommandResultEnvelope | QueryResultEnvelope | ErrorEnvelope | ClosedEnvelope;

/** A validated `frame` envelope with its decoded header. */
export type ReceivedFrame = FrameEnvelope & { readonly header: FrameHeader };
export type ReceivedFromWorker = Exclude<FromWorker, FrameEnvelope> | ReceivedFrame;

/** Longest `error` message carried (longer messages are cut by the sender). */
export const MAX_CHANNEL_MESSAGE_LENGTH = 4096;
const MAX_KINDS = 1024;

function head(value: unknown, kinds: readonly string[], fields: Readonly<Record<string, readonly string[]>>): Result<{ o: Record<string, unknown>; t: string }, ProtocolError> {
  if (!isPlainObject(value)) return fail('bad-shape', '$', 'channel message must be a plain object');
  if (value['v'] !== PROTOCOL_VERSION) return fail('unsupported-version', '$.v', `protocol version ${String(value['v'])} is not supported (expected ${PROTOCOL_VERSION})`);
  const t = value['t'];
  if (typeof t !== 'string') return fail('bad-shape', '$.t', 't must be a string');
  if (!kinds.includes(t)) return fail('unknown-kind', '$.t', `unknown channel message: ${JSON.stringify(t)}`);
  const extra = extraKeys(value, ['v', 't', ...(fields[t] ?? [])]);
  if (extra.length > 0) return fail('bad-shape', '$', `unknown field(s): ${extra.join(', ')}`);
  return ok({ o: value, t });
}

const TO_WORKER_FIELDS: Readonly<Record<string, readonly string[]>> = { command: ['id', 'command'], query: ['request'], shutdown: [] };

/** Validates a message received by the worker. The payload is copied, not yet validated. */
export function validateToWorker(value: unknown): Result<ToWorker, ProtocolError> {
  const h = head(value, Object.keys(TO_WORKER_FIELDS), TO_WORKER_FIELDS);
  if (!h.ok) return h;
  const { o, t } = h.value;
  if (t === 'shutdown') return ok(Object.freeze({ v: PROTOCOL_VERSION, t }));
  if (t === 'command') {
    if (!isU32(o['id'])) return fail('bad-value', '$.id', 'id must be a u32');
    const command = copyJson(o['command'], '$.command');
    if (!command.ok) return command;
    return ok(Object.freeze({ v: PROTOCOL_VERSION, t, id: o['id'], command: command.value }));
  }
  const request = copyJson(o['request'], '$.request');
  if (!request.ok) return request;
  return ok(Object.freeze({ v: PROTOCOL_VERSION, t: 'query', request: request.value }));
}

const FROM_WORKER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  ready: ['configId', 'commandKinds', 'queryKinds', 'speed', 'paused'],
  frame: ['frame'],
  'command-result': ['id', 'ok', 'outcome', 'error'],
  'query-result': ['response'],
  error: ['fatal', 'message'],
  closed: [],
};

function kindList(v: unknown, path: string, pattern: RegExp): Result<readonly string[], ProtocolError> {
  if (!Array.isArray(v) || v.length > MAX_KINDS) return fail('bad-shape', path, `must be an array of at most ${MAX_KINDS} names`);
  for (let i = 0; i < v.length; i++) if (!isName(v[i], pattern)) return fail('bad-value', `${path}[${i}]`, 'not a valid kind name');
  return ok(Object.freeze([...(v as string[])]));
}

function text(v: unknown, path: string): Result<string, ProtocolError> {
  if (typeof v !== 'string') return fail('bad-shape', path, 'must be a string');
  if (v.length > MAX_CHANNEL_MESSAGE_LENGTH) return fail('bad-value', path, `longer than ${MAX_CHANNEL_MESSAGE_LENGTH} characters`);
  return ok(v);
}

/** Validates a message received from the worker; a frame's header is read and validated too. */
export function validateFromWorker(value: unknown): Result<ReceivedFromWorker, ProtocolError> {
  const h = head(value, Object.keys(FROM_WORKER_FIELDS), FROM_WORKER_FIELDS);
  if (!h.ok) return h;
  const { o, t } = h.value;
  const v = PROTOCOL_VERSION;
  switch (t) {
    case 'ready': {
      if (!isU32(o['configId'])) return fail('bad-value', '$.configId', 'configId must be a u32');
      const commandKinds = kindList(o['commandKinds'], '$.commandKinds', DOTTED_NAME_PATTERN);
      if (!commandKinds.ok) return commandKinds;
      const queryKinds = kindList(o['queryKinds'], '$.queryKinds', DOTTED_NAME_PATTERN);
      if (!queryKinds.ok) return queryKinds;
      const speed = o['speed'];
      if (!(SPEED_PRESETS as readonly unknown[]).includes(speed)) return fail('bad-value', '$.speed', `speed must be one of ${SPEED_PRESETS.join(', ')}`);
      if (typeof o['paused'] !== 'boolean') return fail('bad-shape', '$.paused', 'paused must be a boolean');
      return ok(Object.freeze({ v, t, configId: o['configId'], commandKinds: commandKinds.value, queryKinds: queryKinds.value, speed: speed as SpeedPreset, paused: o['paused'] }));
    }
    case 'frame': {
      const frame = o['frame'];
      if (!(frame instanceof ArrayBuffer)) return fail('bad-shape', '$.frame', 'frame must be an ArrayBuffer');
      if (frame.byteLength < FRAME_HEADER_BYTES) return fail('bad-shape', '$.frame', `frame is shorter than its ${FRAME_HEADER_BYTES}-byte header`);
      const header = readFrameHeader(new DataView(frame));
      if (!header.ok) return fail(header.error.code, `$.frame${header.error.path.slice(1)}`, header.error.message);
      return ok(Object.freeze({ v, t, frame, header: header.value }));
    }
    case 'command-result': {
      if (!isU32(o['id'])) return fail('bad-value', '$.id', 'id must be a u32');
      const id = o['id'];
      if (o['ok'] === true) {
        if (Object.hasOwn(o, 'error')) return fail('bad-shape', '$.error', 'a successful result has no error');
        const outcome = copyJson(o['outcome'], '$.outcome');
        if (!outcome.ok) return outcome;
        return ok(Object.freeze({ v, t, id, ok: true, outcome: outcome.value }));
      }
      if (o['ok'] !== false) return fail('bad-shape', '$.ok', 'ok must be true or false');
      if (Object.hasOwn(o, 'outcome')) return fail('bad-shape', '$.outcome', 'a refused command has no outcome');
      const e = o['error'];
      if (!isPlainObject(e)) return fail('bad-shape', '$.error', 'error must be a plain object');
      const extra = extraKeys(e, ['code', 'path', 'message']);
      if (extra.length > 0) return fail('bad-shape', '$.error', `unknown field(s): ${extra.join(', ')}`);
      if (!isName(e['code'], /^[a-z][a-z-]*$/)) return fail('bad-value', '$.error.code', 'code must be a lower-case name');
      const path = text(e['path'], '$.error.path');
      if (!path.ok) return path;
      const message = text(e['message'], '$.error.message');
      if (!message.ok) return message;
      return ok(Object.freeze({ v, t, id, ok: false, error: Object.freeze({ code: e['code'], path: path.value, message: message.value }) }));
    }
    case 'query-result': {
      const r = validateQueryResponse(o['response']);
      if (!r.ok) return fail(r.error.code, `$.response${r.error.path.slice(1)}`, r.error.message);
      return ok(Object.freeze({ v, t, response: r.value }));
    }
    case 'error': {
      if (typeof o['fatal'] !== 'boolean') return fail('bad-shape', '$.fatal', 'fatal must be a boolean');
      const message = text(o['message'], '$.message');
      if (!message.ok) return message;
      return ok(Object.freeze({ v, t, fatal: o['fatal'], message: message.value }));
    }
    default:
      return ok(Object.freeze({ v, t: 'closed' as const }));
  }
}

/** Cuts `message` to `MAX_CHANNEL_MESSAGE_LENGTH` characters (for senders of `error` envelopes). */
export function channelText(message: string): string {
  return message.length <= MAX_CHANNEL_MESSAGE_LENGTH ? message : `${message.slice(0, MAX_CHANNEL_MESSAGE_LENGTH - 1)}…`;
}
