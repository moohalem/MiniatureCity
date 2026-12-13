import { describe, expect, it } from 'vitest';
import { InvariantError, KernelError, LogRing, err, ok, requireRange, simTime, unwrap } from '../src/index.js';

describe('Result', () => {
  it('wraps values and errors', () => {
    expect(ok(3)).toEqual({ ok: true, value: 3 });
    expect(err('full')).toEqual({ ok: false, error: 'full' });
    expect(unwrap(ok(3))).toBe(3);
    expect(() => unwrap(err('closed'))).toThrow(/closed/);
  });
});

describe('errors', () => {
  it('carry codes and invariant names', () => {
    const e = new KernelError('overflow', 'too many');
    expect([e.name, e.code, e.message]).toEqual(['KernelError', 'overflow', 'too many']);
    const i = new InvariantError('occupancy', 'mismatch');
    expect([i.name, i.invariant, i.message]).toEqual(['InvariantError', 'occupancy', 'occupancy: mismatch']);
    expect(() => requireRange(false, 'nope')).toThrow(KernelError);
    expect(() => requireRange(true, 'fine')).not.toThrow();
  });
});

describe('LogRing (ARCHITECTURE §11, SIMULATION §9)', () => {
  it('records enabled levels with sim time and monotonic seq; debug off by default', () => {
    const log = new LogRing({ capacity: 4 });
    expect(log.write('city', simTime(10), 'event.started', 7, { phase: 'active' })).toBe(0);
    expect(log.write('debug', simTime(11), 'noise')).toBe(-1);
    expect(log.isEnabled('debug')).toBe(false);
    expect(log.write('domain', simTime(12), 'journey.disrupted')).toBe(1);
    expect(log.toArray().map((r) => [r.time, r.seq, r.level, r.kind, r.subject])).toEqual([
      [10, 0, 'city', 'event.started', 7],
      [12, 1, 'domain', 'journey.disrupted', -1],
    ]);
    expect(log.nextSeq).toBe(2);
  });

  it('overwrites the oldest record when full and counts drops', () => {
    const log = new LogRing({ capacity: 3, levels: ['debug'] });
    for (let i = 0; i < 5; i++) log.write('debug', simTime(i), `k${i}`);
    expect(log.size).toBe(3);
    expect(log.dropped).toBe(2);
    expect(log.toArray().map((r) => r.kind)).toEqual(['k2', 'k3', 'k4']);
    expect(log.drain().map((r) => r.seq)).toEqual([2, 3, 4]);
    expect(log.size).toBe(0);
    log.write('debug', simTime(9), 'after');
    expect(log.toArray().map((r) => r.seq)).toEqual([5]);
  });

  it('rejects a non-positive capacity', () => {
    expect(() => new LogRing({ capacity: 0 })).toThrow(KernelError);
  });
});
