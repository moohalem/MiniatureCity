import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createScheduler, eventKind, HOUR, SimClock, simTime, type EventHandle, type SimTime } from '../src/index.js';

/**
 * Reference model: a plain list of pending events, popped by sorting on (time, order, seq).
 * Operations are interpreted identically by the model and the scheduler; handlers may schedule
 * events (including at the current time) and cancel/reschedule others.
 */
type Op =
  | { k: 'schedule'; dt: number; order: number }
  | { k: 'cancel'; pick: number }
  | { k: 'reschedule'; pick: number; dt: number }
  | { k: 'advance'; dt: number };

const dtArb = fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 50 }), fc.integer({ min: 0, max: 4 * HOUR }));
const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 5, arbitrary: fc.record({ k: fc.constant('schedule' as const), dt: dtArb, order: fc.integer({ min: 0, max: 3 }) }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('cancel' as const), pick: fc.nat() }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('reschedule' as const), pick: fc.nat(), dt: dtArb }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('advance' as const), dt: dtArb }) },
);

interface MEv {
  time: number;
  order: number;
  seq: number;
  id: number;
}

/** Runs `ops`; fired events with id % 5 === 0 or % 7 === 0 schedule follow-ups (same time / later). */
function runScheduler(ops: readonly Op[], farBucket: number): number[] {
  const clock = new SimClock();
  const s = createScheduler(clock, { farBucket, initialCapacity: 0 });
  const handles: EventHandle[] = []; // top-level schedules only, as in the model
  const fired: number[] = [];
  let nextId = 0;
  const K = eventKind(0);
  const sched = (time: number, order: number): EventHandle => s.schedule(simTime(time), K, nextId++, 0, order);
  const advance = (target: number) => {
    for (;;) {
      const next = s.peekTime();
      if (next > target) break;
      clock.advanceTo(next as SimTime);
      while (s.peekTime() === next) {
        s.drainAt(next as SimTime, (e) => {
          fired.push(e.target);
          if (e.target % 5 === 0) sched(e.time, 3 - (e.target % 4)); // same-time cascade, next pass
          if (e.target % 7 === 0) sched(e.time + 1 + (e.target % 3), e.target % 4);
        });
      }
    }
    clock.advanceTo(simTime(Math.max(clock.now, target)));
  };
  for (const op of ops) {
    if (op.k === 'schedule') handles.push(sched(clock.now + op.dt, op.order));
    else if (op.k === 'advance') advance(clock.now + op.dt);
    else if (handles.length > 0) {
      const k = op.pick % handles.length;
      const h = handles[k] as EventHandle;
      if (op.k === 'cancel') s.cancel(h);
      else if (s.isPending(h)) {
        nextId++; // keep id numbering aligned with the model
        handles[k] = s.reschedule(h, simTime(clock.now + op.dt));
      }
    }
  }
  advance(clock.now + 100 * HOUR);
  expect(s.size).toBe(0);
  return fired;
}

function runModel(ops: readonly Op[]): number[] {
  let now = 0;
  let seq = 0;
  let nextId = 0;
  const pending: MEv[] = [];
  const handles: (MEv | undefined)[] = [];
  const fired: number[] = [];
  const sched = (time: number, order: number): MEv => {
    const e = { time, order, seq: seq++, id: nextId++ };
    pending.push(e);
    return e;
  };
  const cmp = (a: MEv, b: MEv) => a.time - b.time || a.order - b.order || a.seq - b.seq;
  const advance = (target: number) => {
    for (;;) {
      if (pending.length === 0) break;
      pending.sort(cmp);
      const t = (pending[0] as MEv).time;
      if (t > target) break;
      now = t;
      while (pending.some((e) => e.time === t)) {
        const limit = seq; // only events queued when the pass starts
        const pass = pending.filter((e) => e.time === t && e.seq < limit).sort(cmp);
        for (const e of pass) {
          const i = pending.indexOf(e);
          if (i < 0) continue; // cancelled during the pass
          pending.splice(i, 1);
          fired.push(e.id);
          if (e.id % 5 === 0) sched(t, 3 - (e.id % 4));
          if (e.id % 7 === 0) sched(t + 1 + (e.id % 3), e.id % 4);
        }
      }
    }
    now = Math.max(now, target);
  };
  for (const op of ops) {
    if (op.k === 'schedule') handles.push(sched(now + op.dt, op.order));
    else if (op.k === 'advance') advance(now + op.dt);
    else if (handles.length > 0) {
      const k = op.pick % handles.length;
      const e = handles[k];
      const i = e === undefined ? -1 : pending.indexOf(e);
      if (op.k === 'cancel') {
        if (i >= 0) pending.splice(i, 1);
      } else if (i >= 0 && e !== undefined) {
        pending.splice(i, 1);
        nextId++; // mirror the scheduler side's id bookkeeping
        const moved = { time: now + op.dt, order: e.order, seq: seq++, id: e.id };
        pending.push(moved);
        handles[k] = moved;
      }
    }
  }
  advance(now + 100 * HOUR);
  return fired;
}

describe('Scheduler properties', () => {
  it('pop sequence equals the (time, order, seq) reference model for random schedule/cancel/reschedule mixes', () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 120 }), (ops) => {
        expect(runScheduler(ops, HOUR)).toEqual(runModel(ops));
      }),
    );
  });

  it('heap-only and heap + far-queue configurations pop identical sequences', () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 120 }), fc.integer({ min: 1, max: 2 * HOUR }), (ops, bucket) => {
        const heapOnly = runScheduler(ops, 0);
        expect(runScheduler(ops, HOUR)).toEqual(heapOnly);
        expect(runScheduler(ops, bucket)).toEqual(heapOnly);
      }),
    );
  });
});
