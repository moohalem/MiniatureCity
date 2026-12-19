import { KernelError, simTime, type JsonValue, type Result, type SimTime } from '@cityscape/kernel';
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  EVENT_LOG_LEVELS,
  FRAME_HEADER_BYTES,
  FRAME_SCHEMA,
  HOST_COMMAND_KINDS,
  isHostCommand,
  isTimeControl,
  MAX_EVENT_DATA_FIELDS,
  MAX_JSON_DEPTH,
  PROTOCOL_VERSION,
  readFrameHeader,
  SPEED_PRESETS,
  validateCommand,
  validateEventLogRecord,
  validateFrameHeader,
  validateQueryRequest,
  validateQueryResponse,
  writeFrameHeader,
  type ClientCommand,
  type EventLogRecord,
  type FrameHeader,
  type HostCommand,
  type ProtocolError,
  type QueryRequest,
  type QueryResponse,
  type SetSpeedCommand,
  type TimeControlCommand,
} from '../src/index.js';

// Test-only domain commands (real ones belong to domains, plan D5).
type Poke = { k: 'poke'; agent: number; tags?: string[] };
const DOMAIN_KINDS = ['poke'] as const;

const bad = <T>(r: Result<T, ProtocolError>): [string, string] => {
  if (r.ok) throw new Error(`expected an error, got ${JSON.stringify(r.value)}`);
  return [r.error.code, r.error.path];
};
const good = <T>(r: Result<T, ProtocolError>): T => {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.value;
};
const rangeCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};
const cmd = (v: unknown): Result<ClientCommand<Poke>, ProtocolError> => validateCommand<Poke>(v, DOMAIN_KINDS);

const HEADER: FrameHeader = { schema: FRAME_SCHEMA, seq: 7, now: simTime(86_400_000 * 400 + 5), speed: 4.75, attentionVersion: 3 };
const RECORD: EventLogRecord = { time: simTime(1_000), seq: 1, level: 'domain', kind: 'toy.poked', subject: 0x0100_0002, data: { agent: 4, why: 'test' } };
const REQUEST: QueryRequest = { v: PROTOCOL_VERSION, id: 9, kind: 'toy.info', args: { agent: 4, fields: ['a', 'b'], deep: { x: null, y: true } } };
const OK_RESPONSE: QueryResponse = { v: PROTOCOL_VERSION, id: 9, ok: true, result: { name: 'toy', n: [1, 2.5] } };
const ERR_RESPONSE: QueryResponse = { v: PROTOCOL_VERSION, id: 9, ok: false, error: { code: 'not-found', message: 'no agent 4' } };

describe('commands', () => {
  it('accepts host commands and returns frozen copies', () => {
    for (const c of [{ k: 'setSpeed', speed: 600 }, { k: 'pause' }, { k: 'resume' }, { k: 'save', slot: 'auto-1' }, { k: 'load', slot: 'Slot_2' }]) {
      const v = good(cmd(c));
      expect(v).toEqual(c);
      expect(v).not.toBe(c);
      expect(Object.isFrozen(v)).toBe(true);
      expect(isHostCommand(v)).toBe(true);
    }
    for (const s of SPEED_PRESETS) expect(cmd({ k: 'setSpeed', speed: s }).ok).toBe(true);
  });

  it('classifies time control (never stamped or logged) vs session and domain commands', () => {
    expect(['setSpeed', 'pause', 'resume'].map((k) => isTimeControl({ k, speed: 1 } as ClientCommand))).toEqual([true, true, true]);
    expect(isTimeControl({ k: 'save', slot: 'a' })).toBe(false);
    expect(isTimeControl({ k: 'poke', agent: 1 })).toBe(false);
    expect(isHostCommand({ k: 'poke', agent: 1 })).toBe(false);
    expect(HOST_COMMAND_KINDS).toEqual(['setSpeed', 'pause', 'resume', 'save', 'load']);
  });

  it('rejects malformed host commands with paths', () => {
    expect(bad(cmd({ k: 'setSpeed', speed: 2 }))).toEqual(['bad-value', '$.speed']);
    expect(bad(cmd({ k: 'setSpeed', speed: 0 }))).toEqual(['bad-value', '$.speed']);
    expect(bad(cmd({ k: 'setSpeed', speed: Number.NaN }))).toEqual(['bad-value', '$.speed']);
    expect(bad(cmd({ k: 'setSpeed', speed: '5' }))).toEqual(['bad-shape', '$.speed']);
    expect(bad(cmd({ k: 'setSpeed' }))).toEqual(['bad-shape', '$.speed']);
    expect(bad(cmd({ k: 'pause', now: true }))).toEqual(['bad-shape', '$']);
    expect(bad(cmd({ k: 'save', slot: '' }))).toEqual(['bad-value', '$.slot']);
    expect(bad(cmd({ k: 'save', slot: '../etc' }))).toEqual(['bad-value', '$.slot']);
    expect(bad(cmd({ k: 'load', slot: 'x'.repeat(65) }))).toEqual(['bad-value', '$.slot']);
    expect(bad(cmd({ k: 'load' }))).toEqual(['bad-shape', '$.slot']);
    expect(bad(cmd({ k: 'save', slot: 'a', extra: 1 }))).toEqual(['bad-shape', '$']);
  });

  it('accepts domain commands of the closed list via the kernel check', () => {
    const v = good(cmd({ k: 'poke', agent: 3, tags: ['x'] }));
    expect(v).toEqual({ k: 'poke', agent: 3, tags: ['x'] });
    expect(Object.isFrozen((v as Poke).tags)).toBe(true);
  });

  it('rejects unknown kinds and non-JSON domain commands', () => {
    expect(bad(cmd({ k: 'closeRoad', links: [] }))).toEqual(['unknown-kind', '$.k']);
    expect(bad(cmd({ agent: 1 }))).toEqual(['bad-shape', '$.k']);
    expect(bad(cmd({ k: 7 }))).toEqual(['bad-shape', '$.k']);
    expect(bad(cmd(null))).toEqual(['bad-shape', '$']);
    expect(bad(cmd([{ k: 'pause' }]))).toEqual(['bad-shape', '$']);
    expect(bad(cmd(new (class C { k = 'pause'; })()))).toEqual(['bad-shape', '$']);
    // Paths come from the kernel's CommandError.at (Phase 1 PR 0; previously reported at '$').
    expect(bad(cmd({ k: 'poke', agent: Number.POSITIVE_INFINITY }))).toEqual(['bad-value', '$.agent']);
    expect(bad(cmd({ k: 'poke', agent: () => 1 }))).toEqual(['bad-value', '$.agent']);
    expect(bad(cmd({ k: 'poke', agent: undefined }))).toEqual(['bad-value', '$.agent']);
    expect(bad(cmd({ k: 'poke', 'odd key': [0, Number.NaN] }))).toEqual(['bad-value', '$["odd key"][1]']);
  });

  it('rejects -0 anywhere in a domain command (no exact JSON form, plan F11)', () => {
    expect(bad(cmd({ k: 'poke', agent: -0 }))).toEqual(['bad-value', '$.agent']);
    expect(bad(cmd({ k: 'poke', agent: 1, nested: { list: [1, -0] } }))).toEqual(['bad-value', '$.nested.list[1]']);
    expect(bad(cmd({ k: 'poke', 'a-b': -0 }))).toEqual(['bad-value', '$["a-b"]']);
  });

  it('refuses a domain kind list that reuses a host kind', () => {
    expect(rangeCode(() => validateCommand({ k: 'pause' }, ['pause']))).toBe('range');
    expect(rangeCode(() => validateCommand({ k: 'pause' }, 'pause' as unknown as string[]))).toBe('range');
  });

  it('types: discriminated union with narrowing', () => {
    const c = good(cmd({ k: 'setSpeed', speed: 5 }));
    if (isTimeControl(c)) expectTypeOf(c).toEqualTypeOf<TimeControlCommand>();
    if (c.k === 'setSpeed') expectTypeOf(c).toEqualTypeOf<SetSpeedCommand>();
    if (c.k === 'poke') expectTypeOf(c.agent).toEqualTypeOf<number>();
    expectTypeOf<HostCommand['k']>().toEqualTypeOf<'setSpeed' | 'pause' | 'resume' | 'save' | 'load'>();
    // @ts-expect-error 2 is not a speed preset
    const s: SetSpeedCommand = { k: 'setSpeed', speed: 2 };
    // @ts-expect-error domain kinds must be kinds of D
    void (() => validateCommand<Poke>({}, ['nope']));
    void s;
  });
});

describe('frame header', () => {
  it('writes the documented little-endian layout', () => {
    const buf = new ArrayBuffer(FRAME_HEADER_BYTES);
    writeFrameHeader(new DataView(buf), { schema: 1, seq: 0x0403_0201, now: simTime(1), speed: 1, attentionVersion: 0x0a0b_0c0d });
    expect([...new Uint8Array(buf)]).toEqual([1, 0, 0, 0, 1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0xf0, 0x3f, 0, 0, 0x80, 0x3f, 0x0d, 0x0c, 0x0b, 0x0a]);
  });

  it('round-trips through bytes, at an offset, and after transfer', () => {
    const buf = new ArrayBuffer(8 + FRAME_HEADER_BYTES);
    writeFrameHeader(new DataView(buf), HEADER, 8);
    const moved = structuredClone(buf, { transfer: [buf] });
    expect(buf.byteLength).toBe(0);
    expect(good(readFrameHeader(new DataView(moved), 8))).toEqual(HEADER);
    const big: FrameHeader = { ...HEADER, seq: 0xffff_ffff, now: simTime(Number.MAX_SAFE_INTEGER), attentionVersion: 0xffff_ffff, speed: 0 };
    const b2 = new ArrayBuffer(FRAME_HEADER_BYTES);
    writeFrameHeader(new DataView(b2), big);
    expect(good(readFrameHeader(new DataView(b2)))).toEqual(big);
  });

  it('rejects bad bytes without throwing', () => {
    const buf = new ArrayBuffer(FRAME_HEADER_BYTES);
    const view = new DataView(buf);
    writeFrameHeader(view, HEADER);
    expect(bad(readFrameHeader(new DataView(buf, 0, FRAME_HEADER_BYTES - 1)))).toEqual(['bad-shape', '$']);
    view.setUint16(0, 2, true);
    expect(bad(readFrameHeader(view))).toEqual(['unsupported-version', '$.schema']);
    view.setUint16(0, FRAME_SCHEMA, true);
    view.setUint16(2, 1, true);
    expect(bad(readFrameHeader(view))).toEqual(['bad-value', '$']);
    view.setUint16(2, 0, true);
    view.setFloat64(8, 1.5, true);
    expect(bad(readFrameHeader(view))).toEqual(['bad-value', '$.now']);
    view.setFloat64(8, 1, true);
    view.setFloat32(16, Number.NaN, true);
    expect(bad(readFrameHeader(view))).toEqual(['bad-value', '$.speed']);
    view.setFloat32(16, -1, true);
    expect(bad(readFrameHeader(view))).toEqual(['bad-value', '$.speed']);
  });

  it('validates header objects', () => {
    expect(good(validateFrameHeader(HEADER))).toEqual(HEADER);
    expect(bad(validateFrameHeader({ ...HEADER, schema: 2 }))).toEqual(['unsupported-version', '$.schema']);
    expect(bad(validateFrameHeader({ ...HEADER, schema: 'x' }))).toEqual(['bad-shape', '$.schema']);
    expect(bad(validateFrameHeader({ ...HEADER, seq: -1 }))).toEqual(['bad-value', '$.seq']);
    expect(bad(validateFrameHeader({ ...HEADER, speed: 0.1 }))).toEqual(['bad-value', '$.speed']);
    expect(bad(validateFrameHeader({ ...HEADER, speed: -0 }))).toEqual(['bad-value', '$.speed']);
    expect(bad(validateFrameHeader({ ...HEADER, attentionVersion: 2 ** 32 }))).toEqual(['bad-value', '$.attentionVersion']);
    expect(bad(validateFrameHeader({ ...HEADER, extra: 1 }))).toEqual(['bad-shape', '$']);
    expect(bad(validateFrameHeader(null))).toEqual(['bad-shape', '$']);
  });

  it('refuses to write an invalid header or past the view', () => {
    const view = new DataView(new ArrayBuffer(FRAME_HEADER_BYTES));
    expect(rangeCode(() => writeFrameHeader(view, { ...HEADER, speed: 0.1 }))).toBe('range');
    expect(rangeCode(() => writeFrameHeader(view, HEADER, 1))).toBe('range');
    expect(rangeCode(() => readFrameHeader(view, -1))).toBe('range');
  });
});

describe('query envelopes', () => {
  const KINDS = ['toy.info'];

  it('accepts requests and responses', () => {
    const r = good(validateQueryRequest(REQUEST, KINDS));
    expect(r).toEqual(REQUEST);
    expect(Object.isFrozen(r.args['fields'])).toBe(true);
    expect(good(validateQueryResponse(OK_RESPONSE))).toEqual(OK_RESPONSE);
    expect(good(validateQueryResponse(ERR_RESPONSE))).toEqual(ERR_RESPONSE);
    expect(good(validateQueryResponse({ ...OK_RESPONSE, result: null }))).toEqual({ ...OK_RESPONSE, result: null });
  });

  it('rejects bad requests with paths', () => {
    expect(bad(validateQueryRequest({ ...REQUEST, v: 2 }, KINDS))).toEqual(['unsupported-version', '$.v']);
    expect(bad(validateQueryRequest({ ...REQUEST, id: -1 }, KINDS))).toEqual(['bad-value', '$.id']);
    expect(bad(validateQueryRequest({ ...REQUEST, kind: 'toy.other' }, KINDS))).toEqual(['unknown-kind', '$.kind']);
    expect(bad(validateQueryRequest({ ...REQUEST, kind: 1 }, KINDS))).toEqual(['bad-shape', '$.kind']);
    expect(bad(validateQueryRequest({ ...REQUEST, args: [1] }, KINDS))).toEqual(['bad-shape', '$.args']);
    expect(bad(validateQueryRequest({ ...REQUEST, args: { a: [0, -0] } }, KINDS))).toEqual(['bad-value', '$.args.a[1]']);
    expect(bad(validateQueryRequest({ ...REQUEST, args: { d: new Uint8Array(1) } }, KINDS))).toEqual(['bad-shape', '$.args.d']);
    expect(bad(validateQueryRequest({ ...REQUEST, args: JSON.parse('{"__proto__":1}') as object }, KINDS))).toEqual(['bad-value', '$.args.__proto__']);
    const deep = JSON.parse(`${'['.repeat(MAX_JSON_DEPTH + 1)}${']'.repeat(MAX_JSON_DEPTH + 1)}`) as JsonValue;
    expect(bad(validateQueryRequest({ ...REQUEST, args: { deep } }, KINDS))[0]).toBe('bad-value');
    expect(bad(validateQueryRequest({ ...REQUEST, extra: 1 }, KINDS))).toEqual(['bad-shape', '$']);
    expect(bad(validateQueryRequest('x', KINDS))).toEqual(['bad-shape', '$']);
    expect(rangeCode(() => validateQueryRequest(REQUEST, ['Bad Kind']))).toBe('range');
  });

  it('rejects bad responses with paths', () => {
    expect(bad(validateQueryResponse({ ...OK_RESPONSE, ok: 'yes' }))).toEqual(['bad-shape', '$.ok']);
    expect(bad(validateQueryResponse({ v: 1, id: 1, ok: true }))).toEqual(['bad-shape', '$.result']);
    expect(bad(validateQueryResponse({ ...OK_RESPONSE, result: Number.NaN }))).toEqual(['bad-value', '$.result']);
    expect(bad(validateQueryResponse({ ...ERR_RESPONSE, error: { code: 'boom', message: '' } }))).toEqual(['unknown-kind', '$.error.code']);
    expect(bad(validateQueryResponse({ ...ERR_RESPONSE, error: { code: 'failed' } }))).toEqual(['bad-shape', '$.error.message']);
    expect(bad(validateQueryResponse({ ...ERR_RESPONSE, error: { code: 'failed', message: '', stack: '' } }))).toEqual(['bad-shape', '$.error']);
    expect(bad(validateQueryResponse({ ...ERR_RESPONSE, error: 'x' }))).toEqual(['bad-shape', '$.error']);
    expect(bad(validateQueryResponse({ ...ERR_RESPONSE, result: 1 }))).toEqual(['bad-shape', '$']);
  });
});

describe('event-log records', () => {
  it('accepts SIM §9 records and returns frozen copies', () => {
    for (const level of EVENT_LOG_LEVELS) {
      const v = good(validateEventLogRecord({ ...RECORD, level }));
      expect(v).toEqual({ ...RECORD, level });
      expect(Object.isFrozen(v.data)).toBe(true);
    }
  });

  it('rejects bad records with paths', () => {
    const many = Object.fromEntries(Array.from({ length: MAX_EVENT_DATA_FIELDS + 1 }, (_, i) => [`f${i}`, i]));
    const cases: [unknown, [string, string]][] = [
      [{ ...RECORD, time: -1 }, ['bad-value', '$.time']],
      [{ ...RECORD, time: 1.5 }, ['bad-value', '$.time']],
      [{ ...RECORD, seq: 2 ** 53 }, ['bad-value', '$.seq']],
      [{ ...RECORD, level: 'info' }, ['unknown-kind', '$.level']],
      [{ ...RECORD, level: 1 }, ['bad-shape', '$.level']],
      [{ ...RECORD, kind: 'Journey.disrupted' }, ['bad-value', '$.kind']],
      [{ ...RECORD, kind: 'journey..x' }, ['bad-value', '$.kind']],
      [{ ...RECORD, kind: 3 }, ['bad-shape', '$.kind']],
      [{ ...RECORD, subject: -1 }, ['bad-value', '$.subject']],
      [{ ...RECORD, data: [] }, ['bad-shape', '$.data']],
      [{ ...RECORD, data: { nested: { a: 1 } } }, ['bad-shape', '$.data.nested']],
      [{ ...RECORD, data: { flag: true } }, ['bad-shape', '$.data.flag']],
      [{ ...RECORD, data: { n: -0 } }, ['bad-value', '$.data.n']],
      [{ ...RECORD, data: { n: Number.POSITIVE_INFINITY } }, ['bad-value', '$.data.n']],
      [{ ...RECORD, data: { 'bad key': 1 } }, ['bad-value', '$.data["bad key"]']],
      [{ ...RECORD, data: { s: 'x'.repeat(257) } }, ['bad-value', '$.data.s']],
      [{ ...RECORD, data: many }, ['bad-value', '$.data']],
      [{ ...RECORD, extra: 1 }, ['bad-shape', '$']],
      [undefined, ['bad-shape', '$']],
    ];
    for (const [v, e] of cases) expect(bad(validateEventLogRecord(v)), JSON.stringify(v)).toEqual(e);
  });
});

describe('structured clone (postMessage) round trips', () => {
  const values: [string, unknown, (v: unknown) => Result<unknown, ProtocolError>][] = [
    ['setSpeed', { k: 'setSpeed', speed: 30 }, cmd],
    ['save', { k: 'save', slot: 'a' }, cmd],
    ['domain command', { k: 'poke', agent: 1, tags: ['a'] }, cmd],
    ['frame header', HEADER, validateFrameHeader],
    ['query request', REQUEST, (v) => validateQueryRequest(v, ['toy.info'])],
    ['query ok', OK_RESPONSE, validateQueryResponse],
    ['query error', ERR_RESPONSE, validateQueryResponse],
    ['event-log record', RECORD, validateEventLogRecord],
  ];
  for (const [what, v, validate] of values) {
    it(what, () => {
      const valid = good(validate(v));
      const clone = structuredClone(valid);
      expect(clone).toEqual(valid);
      expect(good(validate(clone))).toEqual(valid);
      // validated values are plain JSON as well: JSON round trip is lossless
      expect(JSON.parse(JSON.stringify(valid))).toEqual(valid);
    });
  }
});

describe('compile-time guarantees', () => {
  it('every protocol shape is JSON-plain (no functions, classes or undefined)', () => {
    expectTypeOf<ClientCommand<Poke>>().toExtend<JsonValue>();
    expectTypeOf<FrameHeader>().toExtend<JsonValue>();
    expectTypeOf<QueryRequest>().toExtend<JsonValue>();
    expectTypeOf<QueryResponse>().toExtend<JsonValue>();
    expectTypeOf<EventLogRecord>().toExtend<JsonValue>();
    expectTypeOf<FrameHeader['now']>().toEqualTypeOf<SimTime>();
    expectTypeOf<EventLogRecord['level']>().toEqualTypeOf<'city' | 'domain' | 'trace' | 'debug'>();
    // @ts-expect-error data is flat: no nested objects
    const r: EventLogRecord = { ...RECORD, data: { a: { b: 1 } } };
    // @ts-expect-error the protocol version is a literal
    const q: QueryRequest = { ...REQUEST, v: 2 };
    // @ts-expect-error unknown error code
    const e: QueryResponse = { v: 1, id: 1, ok: false, error: { code: 'boom', message: '' } };
    void [r, q, e];
  });
});
