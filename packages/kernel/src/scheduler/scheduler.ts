/**
 * The DES scheduler (SIMULATION_DESIGN.md §3.2, ADR-006, PHASE_0_PLAN.md §4.4, deviation D2).
 *
 * Ordering: the total order `(time, order, seq)`; `seq` is a global counter incremented by every
 * scheduled occurrence. Nothing depends on wall time, host timers, object identity or `Map`
 * iteration.
 *
 * Event lifecycle and identity: `schedule` returns an `EventHandle` (24-bit slot index + 8-bit
 * generation). PENDING → popped by `drainAt` (consumed: the handle becomes stale before the handler
 * runs) or cancelled by `cancel` (O(1): the generation is bumped at once and the slot is skipped and
 * recycled when it reaches the front of the queue). Stale handles: `cancel` returns false,
 * `isPending` returns false, `reschedule` throws `KernelError('stale-handle')`. A malformed handle
 * (null, reserved or never-allocated index) throws `KernelError('range')`. Generations are 8-bit, so
 * a handle kept across 256 reuses of its slot can alias a newer event (as for table handles).
 *
 * Same-time rule: `drainAt(t)` runs every pending event with `time === t` that is queued when the
 * call starts, in `(order, seq)` order. Events scheduled at `t` while it runs (whatever their
 * `order`) are held back and run in the next pass, which the host starts by calling `drainAt(t)`
 * again (SIMULATION §3.3 step 2). Scheduling before `clock.now` throws `KernelError('range')`.
 *
 * Time limit: event times are safe integers. A recurring series whose next occurrence would exceed
 * `Number.MAX_SAFE_INTEGER` ends cleanly after its last representable occurrence.
 *
 * Far queue: events whose bucket (`floor(time / farBucket)`, default one game hour) lies beyond
 * the heap's horizon wait in the far queue and move into the heap when the next heap event would
 * otherwise reach their bucket. Pop order is identical to a heap-only scheduler.
 *
 * Determinism note: `peekTime` may discard cancelled entries at the front of the queue and so
 * recycle their slots. This is deterministic for a given call sequence, and `hash()` covers only
 * pending events and live series (by slot index), never the free list or queue layout.
 */
import { KernelError, requireRange } from '../errors.js';
import { handleGen, handleIndex, makeHandle, MAX_INDEX, NULL_HANDLE, type Handle } from '../ids.js';
import { f64leBytes } from '../hash/encode.js';
import { xxhash32 } from '../hash/xxhash32.js';
import type { ClockView, Duration, SimTime } from '../time.js';
import { HOUR } from '../time.js';
import { CANCELLED, EventArena, MAX_EVENTS, PENDING } from './arena.js';
import { FarQueue } from './far-queue.js';
import { Heap4 } from './heap4.js';
import { RecurringTable } from './recurring.js';

export type EventKind = number & { readonly __brand: 'EventKind' };
export type EventHandle = Handle<'event'>;
export type RecurringHandle = Handle<'recurring'>;

/** Validates an event kind id (an integer in 0..65535). Kind → handler mapping is the host's. */
export function eventKind(id: number): EventKind {
  requireRange(Number.isInteger(id) && id >= 0 && id <= 0xffff, `event kind must be an integer in 0..65535: ${id}`);
  return id as EventKind;
}

/** What a handler receives. One object is reused for every dispatch: copy fields you keep. */
export interface ScheduledEvent {
  readonly time: SimTime;
  readonly order: number;
  readonly seq: number;
  readonly kind: EventKind;
  readonly target: number;
  readonly arg: number;
  /** The (now consumed) handle of this occurrence. */
  readonly handle: EventHandle;
  /** The series this occurrence belongs to, or `NULL_HANDLE`. */
  readonly recurring: RecurringHandle;
}

export interface SchedulerOptions {
  /** Event slots preallocated (default 1024). */
  readonly initialCapacity?: number;
  /** Most pending events (default and maximum 2^24 − 1). */
  readonly maxEvents?: number;
  /** Far-queue bucket width in ms (default one game hour); 0 disables the far queue. */
  readonly farBucket?: number;
}

export interface Scheduler {
  schedule(time: SimTime, kind: EventKind, target: number, arg?: number, order?: number): EventHandle;
  cancel(h: EventHandle): boolean;
  reschedule(h: EventHandle, time: SimTime): EventHandle;
  isPending(h: EventHandle): boolean;
  every(period: Duration, phase: Duration, kind: EventKind, target: number, order?: number): RecurringHandle;
  cancelRecurring(h: RecurringHandle): boolean;
  peekTime(): SimTime | number;
  drainAt(t: SimTime, dispatch: (e: ScheduledEvent) => void): number;
  readonly size: number;
  readonly seq: number;
}

const NULL = NULL_HANDLE as number;

class EventView implements ScheduledEvent {
  time = 0 as SimTime;
  order = 0;
  seq = 0;
  kind = 0 as EventKind;
  target = 0;
  arg = 0;
  handle = NULL as EventHandle;
  recurring = NULL as RecurringHandle;
}

export class DesScheduler implements Scheduler {
  readonly #clock: ClockView;
  readonly #arena: EventArena;
  readonly #heap: Heap4;
  readonly #far: FarQueue | null;
  readonly #rec = new RecurringTable();
  readonly #deferred: number[] = [];
  readonly #view = new EventView();
  #horizon: number;
  #seq = 0;
  #size = 0;
  #draining = false;
  #drainTime = -1;

  constructor(clock: ClockView, opts: SchedulerOptions = {}) {
    const maxEvents = opts.maxEvents ?? MAX_EVENTS;
    requireRange(Number.isSafeInteger(maxEvents) && maxEvents >= 1 && maxEvents <= MAX_EVENTS, `maxEvents must be in 1..${MAX_EVENTS}: ${maxEvents}`);
    const initial = opts.initialCapacity ?? Math.min(1024, maxEvents);
    requireRange(Number.isSafeInteger(initial) && initial >= 0 && initial <= maxEvents, `initialCapacity must be in 0..${maxEvents}: ${initial}`);
    const bucket = opts.farBucket ?? HOUR;
    requireRange(Number.isSafeInteger(bucket) && bucket >= 0, `farBucket must be a non-negative integer: ${bucket}`);
    this.#clock = clock;
    this.#arena = new EventArena(initial, maxEvents);
    this.#heap = new Heap4(this.#arena);
    this.#far = bucket > 0 ? new FarQueue(bucket) : null;
    this.#horizon = this.#far === null ? Infinity : this.#far.keyOf(clock.now) + 1;
  }

  /** Pending (not cancelled, not consumed) one-shot and recurring occurrences. */
  get size(): number {
    return this.#size;
  }
  /** Next sequence number (count of occurrences ever scheduled). */
  get seq(): number {
    return this.#seq;
  }
  /** Live recurring series. */
  get recurringCount(): number {
    return this.#rec.count;
  }
  /** Event slots allocated (grows by doubling up to `maxEvents`). */
  get capacity(): number {
    return this.#arena.capacity;
  }
  /** Entries waiting in the far queue (including cancelled ones not yet recycled). */
  get farSize(): number {
    return this.#far?.size ?? 0;
  }

  schedule(time: SimTime, kind: EventKind, target: number, arg = 0, order = 0): EventHandle {
    this.#validate(time, kind, target, arg, order);
    return this.#add(time, kind, target, arg, order, NULL);
  }

  isPending(h: EventHandle): boolean {
    const i = handleIndex(h);
    return i < this.#arena.highWater && this.#arena.state[i] === PENDING && this.#arena.gen[i] === handleGen(h);
  }

  cancel(h: EventHandle): boolean {
    const i = this.#slotOf(h);
    if (!this.isPending(h)) return false;
    if (this.#arena.rec[i] !== NULL) {
      throw new KernelError('state', 'this event belongs to a recurring series: use cancelRecurring');
    }
    this.#cancelSlot(i);
    return true;
  }

  reschedule(h: EventHandle, time: SimTime): EventHandle {
    const i = this.#slotOf(h);
    if (!this.isPending(h)) throw new KernelError('stale-handle', `event handle 0x${(h >>> 0).toString(16)} is not pending`);
    const a = this.#arena;
    if (a.rec[i] !== NULL) throw new KernelError('state', 'cannot reschedule an occurrence of a recurring series');
    const kind = (a.kind[i] ?? 0) as EventKind;
    const target = a.target[i] ?? 0;
    const arg = a.arg[i] ?? 0;
    const order = a.order[i] ?? 0;
    this.#validate(time, kind, target, arg, order);
    this.#cancelSlot(i);
    return this.#add(time, kind, target, arg, order, NULL);
  }

  every(period: Duration, phase: Duration, kind: EventKind, target: number, order = 0): RecurringHandle {
    requireRange(Number.isSafeInteger(period) && period >= 1, `period must be a positive integer: ${period}`);
    requireRange(Number.isSafeInteger(phase) && phase >= 0 && phase < period, `phase must be an integer in 0..period-1: ${phase}`);
    const now = this.#clock.now;
    // First occurrence: the smallest phase + k·period strictly after now.
    const first = now < phase ? phase : phase + (Math.floor((now - phase) / period) + 1) * period;
    this.#validate(first as SimTime, kind, target, 0, order);
    const r = this.#rec.alloc();
    const rh = makeHandle<'recurring'>(r, this.#rec.gen[r] ?? 0);
    this.#rec.period[r] = period;
    this.#rec.phase[r] = phase;
    this.#rec.kind[r] = kind;
    this.#rec.target[r] = target;
    this.#rec.order[r] = order;
    this.#rec.pending[r] = this.#add(first as SimTime, kind, target, 0, order, rh);
    return rh;
  }

  cancelRecurring(h: RecurringHandle): boolean {
    const r = handleIndex(h);
    if (r > MAX_INDEX || r >= this.#rec.highWater) throw new KernelError('range', `recurring handle 0x${(h >>> 0).toString(16)} does not name a series`);
    if (this.#rec.live[r] !== true || this.#rec.gen[r] !== handleGen(h)) return false;
    const pending = (this.#rec.pending[r] ?? 0) as EventHandle;
    if (this.isPending(pending)) this.#cancelSlot(handleIndex(pending));
    this.#rec.release(r);
    return true;
  }

  isRecurring(h: RecurringHandle): boolean {
    const r = handleIndex(h);
    return r < this.#rec.highWater && this.#rec.live[r] === true && this.#rec.gen[r] === handleGen(h);
  }

  peekTime(): SimTime | number {
    this.#settle();
    const top = this.#heap.peek();
    return top < 0 ? Infinity : (this.#arena.time[top] ?? 0);
  }

  drainAt(t: SimTime, dispatch: (e: ScheduledEvent) => void): number {
    if (this.#draining) throw new KernelError('state', 'drainAt is not reentrant');
    requireRange(Number.isSafeInteger(t) && t >= 0, `drain time must be a non-negative safe integer: ${t}`);
    const next = this.peekTime();
    if (next < t) throw new KernelError('state', `events at ${next} are still pending; cannot drain ${t}`);
    const a = this.#arena;
    const ev = this.#view;
    let count = 0;
    this.#draining = true;
    this.#drainTime = t;
    try {
      for (;;) {
        this.#settle();
        const top = this.#heap.peek();
        if (top < 0 || a.time[top] !== t) break;
        this.#heap.pop();
        ev.time = t;
        ev.order = a.order[top] ?? 0;
        ev.seq = a.seq[top] ?? 0;
        ev.kind = (a.kind[top] ?? 0) as EventKind;
        ev.target = a.target[top] ?? 0;
        ev.arg = a.arg[top] ?? 0;
        ev.handle = makeHandle<'event'>(top, a.gen[top] ?? 0);
        ev.recurring = (a.rec[top] ?? NULL) as RecurringHandle;
        this.#size -= 1;
        a.release(top, true); // consumed: the handle is stale from here on
        if (ev.recurring !== NULL) {
          const r = handleIndex(ev.recurring);
          const nextTime = t + (this.#rec.period[r] ?? 1);
          if (Number.isSafeInteger(nextTime)) {
            this.#rec.pending[r] = this.#add(nextTime as SimTime, ev.kind, ev.target, 0, ev.order, ev.recurring);
          } else {
            // Boundary policy: a series whose next occurrence would pass Number.MAX_SAFE_INTEGER
            // ends cleanly after this occurrence (its handle becomes stale before the handler runs).
            this.#rec.release(r);
          }
        }
        count += 1;
        dispatch(ev);
      }
    } finally {
      this.#draining = false;
      this.#drainTime = -1;
      for (const s of this.#deferred) {
        if (a.state[s] === CANCELLED) a.release(s, false);
        else this.#enqueue(s);
      }
      this.#deferred.length = 0;
    }
    return count;
  }

  /** Digest of pending events and live series, by slot index (a `HashContributor` for the host). */
  hash(): number {
    const a = this.#arena;
    const words: number[] = [this.#seq, this.#size, this.#rec.count];
    for (let i = 0; i < a.highWater; i++) {
      if (a.state[i] !== PENDING) continue;
      words.push(i, a.gen[i] ?? 0, a.time[i] ?? 0, a.order[i] ?? 0, a.seq[i] ?? 0, a.kind[i] ?? 0, a.target[i] ?? 0, a.arg[i] ?? 0, a.rec[i] ?? 0);
    }
    const r = this.#rec;
    for (let i = 0; i < r.highWater; i++) {
      if (r.live[i] !== true) continue;
      words.push(i, r.gen[i] ?? 0, r.period[i] ?? 0, r.phase[i] ?? 0, r.kind[i] ?? 0, r.target[i] ?? 0, r.order[i] ?? 0, r.pending[i] ?? 0);
    }
    return xxhash32(f64leBytes(words));
  }

  #validate(time: number, kind: number, target: number, arg: number, order: number): void {
    requireRange(Number.isSafeInteger(time), `event time must be a safe integer: ${time}`);
    if (time < this.#clock.now) throw new KernelError('range', `cannot schedule at ${time}, before now (${this.#clock.now})`);
    requireRange(Number.isInteger(kind) && kind >= 0 && kind <= 0xffff, `event kind must be in 0..65535: ${kind}`);
    requireRange(Number.isInteger(target) && target >= 0 && target <= 0xffff_ffff, `event target must be a u32: ${target}`);
    requireRange(Number.isInteger(arg) && arg >= 0 && arg <= 0xffff_ffff, `event arg must be a u32: ${arg}`);
    requireRange(Number.isInteger(order) && order >= 0 && order <= 0xffff, `event order must be in 0..65535: ${order}`);
  }

  #add(time: SimTime, kind: number, target: number, arg: number, order: number, rec: number): EventHandle {
    const a = this.#arena;
    const i = a.alloc();
    a.time[i] = time;
    a.order[i] = order;
    a.seq[i] = this.#seq++;
    a.kind[i] = kind;
    a.target[i] = target;
    a.arg[i] = arg;
    a.rec[i] = rec;
    a.state[i] = PENDING;
    this.#size += 1;
    if (this.#draining && time === this.#drainTime) this.#deferred.push(i);
    else this.#enqueue(i);
    return makeHandle<'event'>(i, a.gen[i] ?? 0);
  }

  #enqueue(i: number): void {
    const time = this.#arena.time[i] ?? 0;
    if (this.#far !== null) {
      const key = this.#far.keyOf(time);
      if (key > this.#horizon) {
        this.#far.add(key, i);
        return;
      }
    }
    this.#heap.push(i);
  }

  #cancelSlot(i: number): void {
    const a = this.#arena;
    a.state[i] = CANCELLED;
    a.gen[i] = ((a.gen[i] ?? 0) + 1) & 0xff;
    this.#size -= 1;
  }

  /** Drops cancelled entries at the front and migrates far buckets the heap has reached. */
  #settle(): void {
    const a = this.#arena;
    const far = this.#far;
    for (;;) {
      let top = this.#heap.peek();
      while (top >= 0 && a.state[top] === CANCELLED) {
        this.#heap.pop();
        a.release(top, false);
        top = this.#heap.peek();
      }
      if (far === null) return;
      const key = far.minKey();
      if (key === Infinity || (top >= 0 && (a.time[top] ?? 0) < key * far.bucket)) return;
      if (key > this.#horizon) this.#horizon = key;
      for (const s of far.takeMin()) {
        if (a.state[s] === CANCELLED) a.release(s, false);
        else this.#heap.push(s);
      }
    }
  }

  #slotOf(h: EventHandle): number {
    const i = handleIndex(h);
    if (i > MAX_INDEX || i >= this.#arena.highWater) {
      throw new KernelError('range', `event handle 0x${(h >>> 0).toString(16)} does not name a slot`);
    }
    return i;
  }
}

/** Creates a scheduler reading `now` from `clock`. */
export function createScheduler(clock: ClockView, opts?: SchedulerOptions): DesScheduler {
  return new DesScheduler(clock, opts);
}
