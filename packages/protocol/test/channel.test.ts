import type { SimTime } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { channelText, FRAME_HEADER_BYTES, MAX_CHANNEL_MESSAGE_LENGTH, PROTOCOL_VERSION, validateFromWorker, validateToWorker, writeFrameHeader } from '../src/index.js';

const v = PROTOCOL_VERSION;
const fail = (r: { ok: boolean; error?: { code: string; path: string } }): [string, string] | 'ok' => (r.ok ? 'ok' : [r.error?.code ?? '', r.error?.path ?? '']);

function frame(seq = 3, now = 1000, speed = 5): ArrayBuffer {
  const b = new ArrayBuffer(FRAME_HEADER_BYTES + 8);
  writeFrameHeader(new DataView(b), { schema: 1, seq, now: now as SimTime, speed, attentionVersion: 0 });
  return b;
}

describe('validateToWorker', () => {
  it('accepts the three envelopes and returns frozen copies', () => {
    const cmd = { v, t: 'command', id: 4, command: { k: 'mark', x: [1, { y: 2 }] } };
    const r = validateToWorker(cmd);
    expect(r).toEqual({ ok: true, value: cmd });
    if (!r.ok) return;
    expect(Object.isFrozen(r.value)).toBe(true);
    cmd.command.x.push(3);
    expect(r.value).not.toEqual(cmd);
    expect(validateToWorker({ v, t: 'query', request: { anything: true } })).toEqual({ ok: true, value: { v, t: 'query', request: { anything: true } } });
    expect(validateToWorker({ v, t: 'shutdown' })).toEqual({ ok: true, value: { v, t: 'shutdown' } });
  });

  it('refuses bad envelopes with a path', () => {
    expect(fail(validateToWorker(null))).toEqual(['bad-shape', '$']);
    expect(fail(validateToWorker({ v: 2, t: 'shutdown' }))).toEqual(['unsupported-version', '$.v']);
    expect(fail(validateToWorker({ v, t: 7 }))).toEqual(['bad-shape', '$.t']);
    expect(fail(validateToWorker({ v, t: 'ready' }))).toEqual(['unknown-kind', '$.t']);
    expect(fail(validateToWorker({ v, t: 'shutdown', now: true }))).toEqual(['bad-shape', '$']);
    expect(fail(validateToWorker({ v, t: 'command', id: 1.5, command: {} }))).toEqual(['bad-value', '$.id']);
    expect(fail(validateToWorker({ v, t: 'command', id: 1, command: { x: -0 } }))).toEqual(['bad-value', '$.command.x']);
    expect(fail(validateToWorker({ v, t: 'command', id: 1, command: () => 1 }))).toEqual(['bad-shape', '$.command']);
    expect(fail(validateToWorker({ v, t: 'query', request: [Number.POSITIVE_INFINITY] }))).toEqual(['bad-value', '$.request[0]']);
  });
});

describe('validateFromWorker', () => {
  it('accepts every envelope', () => {
    const ready = { v, t: 'ready', configId: 0xffff_ffff, commandKinds: ['setSpeed', 'toy.poke', 'mark'], queryKinds: ['host.telemetry'], speed: 600, paused: true };
    expect(validateFromWorker(ready)).toEqual({ ok: true, value: ready });
    const f = frame();
    const r = validateFromWorker({ v, t: 'frame', frame: f });
    expect(r.ok && r.value.t === 'frame' ? [r.value.header, r.value.frame === f] : r).toEqual([{ schema: 1, seq: 3, now: 1000, speed: 5, attentionVersion: 0 }, true]);
    expect(validateFromWorker({ v, t: 'command-result', id: 2, ok: true, outcome: { k: 'queued', applyAt: 5, cseq: 0 } })).toMatchObject({ ok: true, value: { ok: true, outcome: { k: 'queued' } } });
    const refused = { v, t: 'command-result', id: 2, ok: false, error: { code: 'no-such-slot', path: '$.slot', message: 'none' } };
    expect(validateFromWorker(refused)).toEqual({ ok: true, value: refused });
    const qr = { v, t: 'query-result', response: { v, id: 9, ok: false, error: { code: 'bad-args', message: 'x' } } };
    expect(validateFromWorker(qr)).toEqual({ ok: true, value: qr });
    expect(validateFromWorker({ v, t: 'error', fatal: true, message: 'stopped' })).toEqual({ ok: true, value: { v, t: 'error', fatal: true, message: 'stopped' } });
    expect(validateFromWorker({ v, t: 'closed' })).toEqual({ ok: true, value: { v, t: 'closed' } });
  });

  it('refuses malformed envelopes with a path', () => {
    const ready = { v, t: 'ready', configId: 1, commandKinds: [], queryKinds: [], speed: 5, paused: false };
    expect(fail(validateFromWorker({ v, t: 'shutdown' }))).toEqual(['unknown-kind', '$.t']);
    expect(fail(validateFromWorker({ ...ready, configId: -1 }))).toEqual(['bad-value', '$.configId']);
    expect(fail(validateFromWorker({ ...ready, commandKinds: 'x' }))).toEqual(['bad-shape', '$.commandKinds']);
    expect(fail(validateFromWorker({ ...ready, commandKinds: new Array(1025).fill('a') }))).toEqual(['bad-shape', '$.commandKinds']);
    expect(fail(validateFromWorker({ ...ready, queryKinds: ['Bad'] }))).toEqual(['bad-value', '$.queryKinds[0]']);
    expect(fail(validateFromWorker({ ...ready, speed: 2 }))).toEqual(['bad-value', '$.speed']);
    expect(fail(validateFromWorker({ ...ready, paused: 0 }))).toEqual(['bad-shape', '$.paused']);
    expect(fail(validateFromWorker({ v, t: 'frame', frame: new Uint8Array(24) }))).toEqual(['bad-shape', '$.frame']);
    expect(fail(validateFromWorker({ v, t: 'frame', frame: new ArrayBuffer(23) }))).toEqual(['bad-shape', '$.frame']);
    expect(fail(validateFromWorker({ v, t: 'frame', frame: new ArrayBuffer(24) }))).toEqual(['unsupported-version', '$.frame.schema']);
    const neg = frame();
    new DataView(neg).setFloat32(16, -1, true);
    expect(fail(validateFromWorker({ v, t: 'frame', frame: neg }))).toEqual(['bad-value', '$.frame.speed']);
    const cr = { v, t: 'command-result', id: 1 };
    expect(fail(validateFromWorker({ ...cr, id: 'a', ok: true, outcome: 1 }))).toEqual(['bad-value', '$.id']);
    expect(fail(validateFromWorker({ ...cr, ok: true, outcome: 1, error: {} }))).toEqual(['bad-shape', '$.error']);
    expect(fail(validateFromWorker({ ...cr, ok: true, outcome: Number.NaN }))).toEqual(['bad-value', '$.outcome']);
    expect(fail(validateFromWorker({ ...cr, ok: 1 }))).toEqual(['bad-shape', '$.ok']);
    expect(fail(validateFromWorker({ ...cr, ok: false, outcome: 1, error: {} }))).toEqual(['bad-shape', '$.outcome']);
    expect(fail(validateFromWorker({ ...cr, ok: false, error: 'e' }))).toEqual(['bad-shape', '$.error']);
    const e = { code: 'busy', path: '$', message: 'm' };
    expect(fail(validateFromWorker({ ...cr, ok: false, error: { ...e, extra: 1 } }))).toEqual(['bad-shape', '$.error']);
    expect(fail(validateFromWorker({ ...cr, ok: false, error: { ...e, code: 'Busy!' } }))).toEqual(['bad-value', '$.error.code']);
    expect(fail(validateFromWorker({ ...cr, ok: false, error: { ...e, path: 1 } }))).toEqual(['bad-shape', '$.error.path']);
    expect(fail(validateFromWorker({ ...cr, ok: false, error: { ...e, message: 'x'.repeat(MAX_CHANNEL_MESSAGE_LENGTH + 1) } }))).toEqual(['bad-value', '$.error.message']);
    expect(fail(validateFromWorker({ v, t: 'query-result', response: { v, id: 1, ok: true } }))).toEqual(['bad-shape', '$.response.result']);
    expect(fail(validateFromWorker({ v, t: 'error', fatal: 'yes', message: '' }))).toEqual(['bad-shape', '$.fatal']);
    expect(fail(validateFromWorker({ v, t: 'error', fatal: false, message: 3 }))).toEqual(['bad-shape', '$.message']);
  });

  it('channelText cuts long messages', () => {
    expect(channelText('short')).toBe('short');
    const long = channelText('y'.repeat(MAX_CHANNEL_MESSAGE_LENGTH * 2));
    expect(long).toHaveLength(MAX_CHANNEL_MESSAGE_LENGTH);
    expect(long.endsWith('…')).toBe(true);
  });
});
