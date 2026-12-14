import { describe, expect, it } from 'vitest';
import {
  createScheduler,
  eventKind,
  HOUR,
  KernelError,
  makeHandle,
  NULL_HANDLE,
  SimClock,
  simTime,
  type DesScheduler,
  type Duration,
  type EventHandle,
  type RecurringHandle,
  type ScheduledEvent,
  type SimTime,
} from '../src/index.js';

const K = eventKind(1);
const t = (ms: number) => simTime(ms);
const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};

type Rec = [time: number, order: number, target: number, arg: number];

function setup(opts?: Parameters<typeof createScheduler>[1]) {
  const clock = new SimClock();
  const s = createScheduler(clock, opts);
  const log: Rec[] = [];
  const record = (e: ScheduledEvent) => log.push([e.time, e.order, e.target, e.arg]);
  /** Runs the advance loop's event part until `until` (inclusive): every pass of every instant. */
  const run = (until: number, onEvent?: (e: ScheduledEvent) => void) => {
    for (;;) {
      const next = s.peekTime();
      if (next > until) break;
      clock.advanceTo(next as SimTime);
      while (s.peekTime() === next) s.drainAt(next as SimTime, onEvent ?? record);
    }
  };
  return { clock, s, log, record, run };
}

describe('Scheduler: ordering', () => {
  it('is empty at start', () => {
    const { s } = setup();
    expect([s.peekTime(), s.size, s.seq, s.drainAt(t(0), () => undefined)]).toEqual([Infinity, 0, 0, 0]);
  });

  it('pops by time, then order, then insertion sequence', () => {
    const { s, log, run } = setup();
    s.schedule(t(50), K, 1);
    s.schedule(t(10), K, 2, 0, 5);
    s.schedule(t(10), K, 3, 0, 1);
    s.schedule(t(10), K, 4, 0, 5);
    s.schedule(t(10), K, 5, 0, 1);
    s.schedule(t(30), K, 6);
    expect(s.peekTime()).toBe(10);
    run(1000);
    expect(log.map((r) => r[2])).toEqual([3, 5, 2, 4, 6, 1]);
    expect(s.size).toBe(0);
  });

  it('runs events scheduled at the current time in the next pass, whatever their order', () => {
    const { s, clock, log } = setup();
    s.schedule(t(10), K, 1, 0, 50);
    s.schedule(t(10), K, 2, 0, 60);
    clock.advanceTo(t(10));
    const first = s.drainAt(t(10), (e) => {
      log.push([e.time, e.order, e.target, e.arg]);
      if (e.target === 1) {
        s.schedule(t(10), K, 10, 0, 0); // lower order than the queued event 2
        s.schedule(t(11), K, 11);
      }
    });
    expect(first).toBe(2);
    expect(log.map((r) => r[2])).toEqual([1, 2]);
    expect(s.peekTime()).toBe(10);
    expect(s.drainAt(t(10), (e) => log.push([e.time, e.order, e.target, e.arg]))).toBe(1);
    expect(log.map((r) => r[2])).toEqual([1, 2, 10]);
    expect(s.peekTime()).toBe(11);
  });

  it('passes the full event to the handler, with a consumed handle', () => {
    const { s, clock } = setup();
    const h = s.schedule(t(5), eventKind(7), 0xffff_ffff, 0xffff_ffff, 0xffff);
    clock.advanceTo(t(5));
    let seen: ScheduledEvent | undefined;
    s.drainAt(t(5), (e) => {
      seen = { ...e };
      expect(s.isPending(e.handle)).toBe(false);
      expect(s.cancel(e.handle)).toBe(false);
    });
    expect(seen).toEqual({ time: 5, order: 0xffff, seq: 0, kind: 7, target: 0xffff_ffff, arg: 0xffff_ffff, handle: h, recurring: NULL_HANDLE });
  });
});

describe('Scheduler: cancellation and handles', () => {
  it('cancel before execution skips the event; stale and consumed handles return false', () => {
    const { s, log, run } = setup();
    const a = s.schedule(t(10), K, 1);
    const b = s.schedule(t(20), K, 2);
    expect(s.cancel(a)).toBe(true);
    expect([s.cancel(a), s.isPending(a), s.size]).toEqual([false, false, 1]);
    run(100);
    expect(log.map((r) => r[2])).toEqual([2]);
    expect(s.cancel(b)).toBe(false); // consumed
    // Slots are recycled with a new generation: old handles stay stale.
    const c = s.schedule(t(200), K, 3);
    expect(c).not.toBe(a);
    expect(c).not.toBe(b);
    expect([s.isPending(a), s.isPending(b), s.isPending(c)]).toEqual([false, false, true]);
  });

  it('rejects malformed handles', () => {
    const { s } = setup();
    s.schedule(t(1), K, 0);
    for (const bad of [NULL_HANDLE as EventHandle, makeHandle<'event'>(500, 0)]) {
      expect(s.isPending(bad)).toBe(false);
      expect(code(() => s.cancel(bad))).toBe('range');
      expect(code(() => s.reschedule(bad, t(5)))).toBe('range');
    }
    expect(code(() => s.cancelRecurring(NULL_HANDLE as RecurringHandle))).toBe('range');
  });

  it('cancels from inside a handler, including same-time events of the current pass', () => {
    const { s, log, clock } = setup();
    const hs: EventHandle[] = [];
    for (let i = 0; i < 4; i++) hs.push(s.schedule(t(10), K, i));
    clock.advanceTo(t(10));
    s.drainAt(t(10), (e) => {
      log.push([e.time, e.order, e.target, e.arg]);
      if (e.target === 0) {
        s.cancel(hs[2] as EventHandle);
        const deferred = s.schedule(t(10), K, 99);
        s.cancel(deferred); // cancelled while held for the next pass
      }
    });
    expect(log.map((r) => r[2])).toEqual([0, 1, 3]);
    expect([s.peekTime(), s.size]).toEqual([Infinity, 0]);
  });

  it('reschedule moves an event and returns a new handle with a new seq', () => {
    const { s, log, run } = setup();
    const a = s.schedule(t(10), K, 1, 4, 2);
    s.schedule(t(30), K, 2);
    const b = s.reschedule(a, t(40));
    expect([s.isPending(a), s.isPending(b)]).toEqual([false, true]);
    run(100);
    expect(log).toEqual([
      [30, 0, 2, 0],
      [40, 2, 1, 4],
    ]);
    expect(code(() => s.reschedule(b, t(200)))).toBe('stale-handle');
  });

  it('validates schedule arguments and refuses the past', () => {
    const { s, clock } = setup();
    clock.advanceTo(t(100));
    expect(code(() => s.schedule(t(99), K, 0))).toBe('range');
    expect(code(() => s.schedule(1.5 as SimTime, K, 0))).toBe('range');
    expect(code(() => s.schedule(Number.MAX_SAFE_INTEGER + 2 as SimTime, K, 0))).toBe('range');
    expect(code(() => s.schedule(t(100), 70000 as never, 0))).toBe('range');
    expect(code(() => s.schedule(t(100), K, -1))).toBe('range');
    expect(code(() => s.schedule(t(100), K, 0, 2 ** 32))).toBe('range');
    expect(code(() => s.schedule(t(100), K, 0, 0, 65536))).toBe('range');
    expect(code(() => eventKind(-1))).toBe('range');
    const h = s.schedule(t(100), K, 0);
    expect(code(() => s.reschedule(h, t(5)))).toBe('range');
    expect(s.isPending(h)).toBe(true); // a failed reschedule leaves the event alone
    s.schedule(t(Number.MAX_SAFE_INTEGER), K, 0); // the latest representable time is fine
  });

  it('drainAt refuses to skip pending earlier events and is not reentrant', () => {
    const { s, clock } = setup();
    s.schedule(t(10), K, 0);
    s.schedule(t(20), K, 0);
    expect(code(() => s.drainAt(t(20), () => undefined))).toBe('state');
    clock.advanceTo(t(10));
    expect(code(() => s.drainAt(t(10), () => s.drainAt(t(10), () => undefined)))).toBe('state');
    expect(code(() => s.drainAt(-1 as SimTime, () => undefined))).toBe('range');
  });

  it('a handler exception propagates and leaves held same-time events queued', () => {
    const { s, clock } = setup();
    s.schedule(t(10), K, 1);
    s.schedule(t(10), K, 2);
    clock.advanceTo(t(10));
    expect(() =>
      s.drainAt(t(10), (e) => {
        s.schedule(t(10), K, 3);
        if (e.target === 1) throw new RangeError('boom');
      }),
    ).toThrow(RangeError);
    const rest: number[] = [];
    while (s.peekTime() === 10) s.drainAt(t(10), (e) => rest.push(e.target));
    expect(rest).toEqual([2, 3]);
  });

  it('throws overflow at maxEvents and recovers after events are consumed', () => {
    const { s, run } = setup({ maxEvents: 20, initialCapacity: 0 });
    for (let i = 0; i < 20; i++) s.schedule(t(i), K, i);
    expect(code(() => s.schedule(t(5), K, 0))).toBe('overflow');
    run(4);
    s.schedule(t(100), K, 0);
    expect(s.size).toBe(16);
  });

  it('validates options', () => {
    const clock = new SimClock();
    for (const o of [{ maxEvents: 0 }, { maxEvents: 2 ** 24 }, { initialCapacity: -1 }, { farBucket: -5 }, { farBucket: 0.5 }]) {
      expect(code(() => createScheduler(clock, o))).toBe('range');
    }
  });
});

describe('Scheduler: far queue', () => {
  it('holds events beyond the horizon and pops them in the same order as heap-only', () => {
    const times = [5 * HOUR + 3, 10, 2 * HOUR, 5 * HOUR + 3, HOUR - 1, 30 * HOUR, 2 * HOUR, 3 * HOUR];
    const results: Rec[][] = [];
    for (const farBucket of [HOUR, 0, 1000]) {
      const { s, log, run } = setup({ farBucket });
      times.forEach((tm, i) => s.schedule(t(tm), K, i, 0, i % 3));
      if (farBucket === HOUR) expect(s.farSize).toBeGreaterThan(0);
      run(40 * HOUR);
      results.push(log);
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
  });

  it('skips cancelled far events and accepts new events into migrated buckets', () => {
    const { s, log, run, clock } = setup();
    const far = s.schedule(t(5 * HOUR), K, 1);
    s.schedule(t(5 * HOUR + 10), K, 2);
    s.cancel(far);
    run(5 * HOUR + 10);
    expect(log.map((r) => r[2])).toEqual([2]);
    expect(clock.now).toBe(5 * HOUR + 10);
    s.schedule(t(5 * HOUR + 20), K, 3); // same bucket as already migrated events
    s.schedule(t(9 * HOUR), K, 4);
    run(10 * HOUR);
    expect(log.map((r) => r[2])).toEqual([2, 3, 4]);
    expect(s.farSize).toBe(0);
  });
});

describe('Scheduler: recurring events', () => {
  it('fires at phase + k·period strictly after now, and stops when cancelled', () => {
    const { s, log, run, clock } = setup();
    const r = s.every(100 as Duration, 30 as Duration, K, 7, 3);
    expect([s.size, s.recurringCount, s.peekTime()]).toEqual([1, 1, 30]);
    run(330);
    expect(log.map((x) => x[0])).toEqual([30, 130, 230, 330]);
    expect(log.every((x) => x[1] === 3 && x[2] === 7)).toBe(true);
    expect(s.cancelRecurring(r)).toBe(true);
    expect([s.cancelRecurring(r), s.isRecurring(r), s.size, s.recurringCount]).toEqual([false, false, 0, 0]);
    clock.advanceTo(t(1000));
    const r2 = s.every(100 as Duration, 0 as Duration, K, 8);
    expect(s.peekTime()).toBe(1100); // strictly after now, even on a boundary
    expect(r2).not.toBe(r);
  });

  it('a handler can stop its own series; occurrences cannot be cancelled one by one', () => {
    const { s, run } = setup();
    let fired = 0;
    s.every(10 as Duration, 0 as Duration, K, 1);
    run(100, (e) => {
      fired += 1;
      expect(code(() => s.cancel(s.schedule(t(e.time + 1), K, 0)))).toBe('no error');
      if (fired === 3) expect(s.cancelRecurring(e.recurring)).toBe(true);
    });
    expect(fired).toBe(3);
    expect(s.recurringCount).toBe(0);
  });

  it('refuses to cancel or reschedule a single occurrence of a series', () => {
    const { s } = setup();
    const r = s.every(10 as Duration, 0 as Duration, K, 2);
    const occurrence = makeHandle<'event'>(0, 0); // the series' first occurrence took slot 0
    expect(s.isPending(occurrence)).toBe(true);
    expect(code(() => s.cancel(occurrence))).toBe('state');
    expect(code(() => s.reschedule(occurrence, t(50)))).toBe('state');
    expect([s.isRecurring(r), s.isPending(occurrence)]).toEqual([true, true]);
  });

  it('validates period and phase', () => {
    const { s } = setup();
    expect(code(() => s.every(0 as Duration, 0 as Duration, K, 0))).toBe('range');
    expect(code(() => s.every(10 as Duration, 10 as Duration, K, 0))).toBe('range');
    expect(code(() => s.every(10 as Duration, -1 as Duration, K, 0))).toBe('range');
  });
});

describe('Scheduler: hashing', () => {
  const build = (farBucket: number, peekOften: boolean): DesScheduler => {
    const { s, run } = setup({ farBucket });
    const hs: EventHandle[] = [];
    for (let i = 0; i < 50; i++) hs.push(s.schedule(t((i * 7919) % (6 * HOUR)), K, i, i, i % 4));
    s.every(HOUR as Duration, 0 as Duration, K, 1);
    for (let i = 0; i < 50; i += 3) s.cancel(hs[i] as EventHandle);
    if (peekOften) for (let i = 0; i < 5; i++) s.peekTime();
    run(2 * HOUR);
    return s;
  };

  it('is equal for equal histories and independent of extra peeks', () => {
    expect(build(HOUR, false).hash()).toBe(build(HOUR, true).hash());
    expect(build(HOUR, false).hash()).toBe(build(HOUR, false).hash());
  });

  it('changes when pending events change', () => {
    const a = build(HOUR, false);
    const before = a.hash();
    a.schedule(t(10 * HOUR), K, 1);
    expect(a.hash()).not.toBe(before);
  });
});

describe('Scheduler: scale (plan §6.2)', () => {
  it('drains 10^6 events with duplicate timestamps, half cancelled, in order and without leaks', () => {
    const { s, clock } = setup();
    const N = 1_000_000;
    const hs: EventHandle[] = new Array<EventHandle>(N);
    for (let i = 0; i < N; i++) hs[i] = s.schedule(t((i * 7919) % 5000), K, i, 0, i % 3);
    for (let i = 0; i < N; i += 2) s.cancel(hs[i] as EventHandle);
    expect(s.size).toBe(N / 2);
    let count = 0;
    let lastT = -1;
    let lastO = -1;
    let lastSeq = -1;
    for (;;) {
      const next = s.peekTime();
      if (next === Infinity) break;
      clock.advanceTo(next as SimTime);
      count += s.drainAt(next as SimTime, (e) => {
        const okOrder = e.time > lastT || (e.time === lastT && (e.order > lastO || (e.order === lastO && e.seq > lastSeq)));
        if (!okOrder || e.target % 2 === 0) throw new Error(`bad pop ${e.time}/${e.order}/${e.seq}`);
        lastT = e.time;
        lastO = e.order;
        lastSeq = e.seq;
      });
    }
    expect([count, s.size, s.peekTime()]).toEqual([N / 2, 0, Infinity]);
    // Every slot was recycled: a new burst of the same size reuses them instead of growing.
    const cap = s.capacity;
    for (let i = 0; i < N; i++) s.schedule(t(clock.now + 1), K, i);
    expect([s.size, s.capacity]).toEqual([N, cap]);
  }, 60_000); // ~2 s normally; several times slower under v8 coverage instrumentation
});

describe('Scheduler: upper time boundary (review on PR #6)', () => {
  it('ends a recurring series cleanly when its next occurrence would pass MAX_SAFE_INTEGER', () => {
    const { s, clock } = setup();
    const MAX = Number.MAX_SAFE_INTEGER;
    clock.advanceTo(t(MAX - 25));
    const period = 10;
    const phase = (MAX - 5) % period;
    const r = s.every(period as Duration, phase as Duration, K, 4);
    const fired: number[] = [];
    let stillRecurringInHandler = true;
    for (let guard = 0; guard < 10; guard++) {
      const next = s.peekTime();
      if (next === Infinity) break;
      clock.advanceTo(next as SimTime);
      while (s.peekTime() === next) {
        s.drainAt(next as SimTime, (e) => {
          fired.push(e.time);
          if (e.time === MAX - 5) stillRecurringInHandler = s.isRecurring(e.recurring);
        });
      }
    }
    expect(fired).toEqual([MAX - 15, MAX - 5]);
    expect(stillRecurringInHandler).toBe(false); // already ended when the last occurrence ran
    expect([s.size, s.recurringCount, s.peekTime(), s.isRecurring(r), s.cancelRecurring(r)]).toEqual([0, 0, Infinity, false, false]);
    // Every pending time stays drainable: nothing invalid was queued.
    s.schedule(t(MAX), K, 1);
    clock.advanceTo(t(MAX));
    expect(s.drainAt(t(MAX), () => undefined)).toBe(1);
  });
});
