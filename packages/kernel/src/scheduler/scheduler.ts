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
import { CANCELLED, EventArena, FREE, MAX_EVENTS, PENDING, type EventColumns } from './arena.js';
import { FarQueue } from './far-queue.js';
import { Heap4 } from './heap4.js';
import { RecurringTable, type RecurringColumns } from './recurring.js';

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

/**
 * The scheduler's complete state between instants (snapshot form, PHASE_0_PLAN §4.6 "sched"):
 * everything that decides future pops *and* future handles, so a restored scheduler behaves
 * exactly like the original: slot columns over `[0, highWater)`, the free lists (their order
 * decides the next handles), the heap array and far-queue buckets as laid out (the layout decides
 * when cancelled slots are recycled), the horizon, `seq` and the recurring series.
 */
export interface SchedulerState {
  /** Far-queue bucket width (0: no far queue). A restore needs the same value. */
  readonly farBucket: number;
  /** Far-queue horizon bucket key (+Infinity without a far queue). */
  readonly horizon: number;
  /** Next sequence number. */
  readonly seq: number;
  readonly slots: EventColumns;
  /** Free event slots, bottom to top. */
  readonly free: Uint32Array;
  /** Heap array (slots, heap order). */
  readonly heap: Uint32Array;
  /** Far-queue buckets, ascending keys, slots in insertion order. */
  readonly far: readonly { readonly key: number; readonly slots: Uint32Array }[];
  readonly recurring: RecurringColumns;
}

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
  /** Far-queue bucket width in ms (0: no far queue). */
  get farBucket(): number {
    return this.#far?.bucket ?? 0;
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

  /**
   * Copies the complete state (see `SchedulerState`). Pure: it does not settle the queue, so taking
   * a snapshot never changes what happens next. Only between instants (not during `drainAt`).
   */
  exportState(): SchedulerState {
    if (this.#draining) throw new KernelError('state', 'cannot export the scheduler during drainAt');
    const a = this.#arena;
    const hw = a.highWater;
    const r = this.#rec;
    return {
      farBucket: this.#far?.bucket ?? 0,
      horizon: this.#horizon,
      seq: this.#seq,
      slots: {
        time: a.time.slice(0, hw),
        order: a.order.slice(0, hw),
        seq: a.seq.slice(0, hw),
        kind: a.kind.slice(0, hw),
        target: a.target.slice(0, hw),
        arg: a.arg.slice(0, hw),
        rec: a.rec.slice(0, hw),
        gen: a.gen.slice(0, hw),
        state: a.state.slice(0, hw),
      },
      free: a.freeList(),
      heap: this.#heap.slots().slice(),
      far: this.#far?.buckets() ?? [],
      recurring: {
        period: Float64Array.from(r.period),
        phase: Float64Array.from(r.phase),
        kind: Uint16Array.from(r.kind),
        target: Uint32Array.from(r.target),
        order: Uint16Array.from(r.order),
        gen: Uint8Array.from(r.gen),
        live: Uint8Array.from(r.live, (x) => (x ? 1 : 0)),
        pending: Uint32Array.from(r.pending),
        free: r.freeList(),
      },
    };
  }

  /**
   * Validates `s` as a state this scheduler could have reached by `now` and returns a function that
   * installs it; nothing changes before that call. Throws `KernelError('range')` on any
   * inconsistency (see the checks below), `KernelError('state')` during `drainAt`.
   */
  prepareRestore(s: SchedulerState, now: number): () => void {
    if (this.#draining) throw new KernelError('state', 'cannot restore the scheduler during drainAt');
    checkSchedulerState(s, now, this.#far?.bucket ?? 0, this.#arena.maxEvents);
    const pending = countPending(s.slots.state);
    return () => {
      this.#arena.load(s.slots, s.free);
      this.#heap.load(s.heap);
      this.#far?.load(s.far);
      this.#rec.load(s.recurring);
      this.#seq = s.seq;
      this.#size = pending;
      this.#horizon = s.horizon;
      this.#deferred.length = 0;
    };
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

function countPending(state: Uint8Array): number {
  let n = 0;
  for (const x of state) if (x === PENDING) n += 1;
  return n;
}

/**
 * Throws `KernelError('range')` unless `s` is a reachable scheduler state at time `now` with the
 * given far-queue bucket. Checks: column lengths; slot states; FREE slots all zero; every slot below
 * `highWater` in exactly one of free list, heap or far queue (FREE ⇔ free list); live slots with
 * distinct `seq` below `s.seq`; pending events not before `now`; the heap property; far buckets
 * ascending, non-empty, beyond the horizon and holding only their own times; heap entries within
 * the horizon; recurring series and their single pending occurrence pointing at each other.
 */
function checkSchedulerState(s: SchedulerState, now: number, farBucket: number, maxEvents: number): void {
  const bad = (m: string): never => {
    throw new KernelError('range', `scheduler snapshot: ${m}`);
  };
  const c = s.slots;
  const hw = c.state.length;
  if ([c.time, c.order, c.seq, c.kind, c.target, c.arg, c.rec, c.gen].some((x) => x.length !== hw)) bad('slot columns differ in length');
  if (hw > maxEvents) bad(`${hw} slots exceed maxEvents ${maxEvents}`);
  if (s.farBucket !== farBucket) bad(`far-queue bucket ${s.farBucket} differs from this scheduler's ${farBucket}`);
  if (!Number.isSafeInteger(s.seq) || s.seq < 0) bad(`invalid seq ${s.seq}`);
  if (farBucket === 0 ? s.horizon !== Infinity : !Number.isSafeInteger(s.horizon)) bad(`invalid horizon ${s.horizon}`);
  if (!Number.isSafeInteger(now) || now < 0) bad(`invalid now ${now}`);
  const where = new Uint8Array(hw); // 0 unseen, 1 free list, 2 queued
  const seqs: number[] = [];
  for (let i = 0; i < hw; i++) {
    const st = c.state[i] ?? 0;
    const time = c.time[i] ?? 0;
    const sq = c.seq[i] ?? 0;
    if (st === FREE) {
      if (time !== 0 || sq !== 0 || c.order[i] !== 0 || c.kind[i] !== 0 || c.target[i] !== 0 || c.arg[i] !== 0 || c.rec[i] !== 0 || Object.is(time, -0) || Object.is(sq, -0)) {
        bad(`free slot ${i} is not cleared`);
      }
      continue;
    }
    if (st !== PENDING && st !== CANCELLED) bad(`slot ${i} has state ${st}`);
    if (!Number.isSafeInteger(time) || time < 0) bad(`slot ${i} has time ${time}`);
    if (!Number.isSafeInteger(sq) || sq < 0 || sq >= s.seq) bad(`slot ${i} has seq ${sq}`);
    if (st === PENDING && time < now) bad(`pending slot ${i} at ${time} is before now (${now})`);
    seqs.push(sq);
  }
  seqs.sort((x, y) => x - y);
  for (let k = 1; k < seqs.length; k++) if (seqs[k] === seqs[k - 1]) bad(`duplicate seq ${seqs[k] ?? 0}`);
  for (const i of s.free) {
    if (i >= hw || c.state[i] !== FREE || where[i] !== 0) bad(`bad free-list entry ${i}`);
    where[i] = 1;
  }
  const queued = (i: number): void => {
    if (i >= hw || c.state[i] === FREE || where[i] !== 0) bad(`bad queue entry ${i}`);
    where[i] = 2;
  };
  const less = (x: number, y: number): boolean => {
    const tx = c.time[x] ?? 0;
    const ty = c.time[y] ?? 0;
    if (tx !== ty) return tx < ty;
    const ox = c.order[x] ?? 0;
    const oy = c.order[y] ?? 0;
    return ox !== oy ? ox < oy : (c.seq[x] ?? 0) < (c.seq[y] ?? 0);
  };
  s.heap.forEach((slot, k) => {
    queued(slot);
    if (k > 0 && less(slot, s.heap[(k - 1) >> 2] ?? 0)) bad(`heap order broken at ${k}`);
    if (farBucket > 0 && Math.floor((c.time[slot] ?? 0) / farBucket) > s.horizon) bad(`heap slot ${slot} lies beyond the horizon`);
  });
  let lastKey = -Infinity;
  for (const b of s.far) {
    if (farBucket === 0) bad('far-queue buckets without a far queue');
    if (!Number.isSafeInteger(b.key) || b.key <= lastKey || b.key <= s.horizon || b.slots.length === 0) bad(`bad far bucket ${b.key}`);
    lastKey = b.key;
    for (const slot of b.slots) {
      queued(slot);
      if (Math.floor((c.time[slot] ?? 0) / farBucket) !== b.key) bad(`slot ${slot} is in far bucket ${b.key} but its time is not`);
    }
  }
  for (let i = 0; i < hw; i++) if (where[i] === 0) bad(`slot ${i} is neither free nor queued`);

  const r = s.recurring;
  const rhw = r.live.length;
  if ([r.period, r.phase, r.kind, r.target, r.order, r.gen, r.pending].some((x) => x.length !== rhw)) bad('recurring columns differ in length');
  if (rhw > MAX_INDEX + 1) bad('too many recurring series');
  const rFree = new Uint8Array(rhw);
  for (const i of r.free) {
    if (i >= rhw || r.live[i] !== 0 || rFree[i] !== 0) bad(`bad recurring free-list entry ${i}`);
    rFree[i] = 1;
  }
  for (let i = 0; i < rhw; i++) {
    const lv = r.live[i];
    const period = r.period[i] ?? 0;
    const phase = r.phase[i] ?? 0;
    if (lv === 0) {
      if (rFree[i] !== 1) bad(`recurring slot ${i} is neither live nor free`);
      if (period !== 0 || phase !== 0 || r.kind[i] !== 0 || r.target[i] !== 0 || r.order[i] !== 0 || r.pending[i] !== 0 || Object.is(period, -0) || Object.is(phase, -0)) {
        bad(`free recurring slot ${i} is not cleared`);
      }
      continue;
    }
    if (lv !== 1) bad(`recurring slot ${i} has live flag ${lv ?? 0}`);
    if (!Number.isSafeInteger(period) || period < 1 || !Number.isSafeInteger(phase) || phase < 0 || phase >= period) bad(`series ${i} has period ${period}, phase ${phase}`);
    const p = r.pending[i] ?? 0;
    const e = handleIndex(p as EventHandle);
    const rh = makeHandle<'recurring'>(i, r.gen[i] ?? 0) as number;
    if (e >= hw || c.state[e] !== PENDING || c.gen[e] !== handleGen(p as EventHandle) || c.rec[e] !== rh) bad(`series ${i} does not own a pending occurrence`);
  }
  for (let i = 0; i < hw; i++) {
    if (c.state[i] !== PENDING || c.rec[i] === NULL) continue;
    const h = c.rec[i] ?? 0;
    const k = handleIndex(h as RecurringHandle);
    if (k >= rhw || r.live[k] !== 1 || r.gen[k] !== handleGen(h as RecurringHandle) || r.pending[k] !== (makeHandle<'event'>(i, c.gen[i] ?? 0) as number)) {
      bad(`pending slot ${i} names a series that does not own it`);
    }
    const time = c.time[i] ?? 0;
    if (c.kind[i] !== r.kind[k] || c.target[i] !== r.target[k] || c.order[i] !== r.order[k] || c.arg[i] !== 0 || time % (r.period[k] ?? 1) !== r.phase[k]) {
      bad(`occurrence ${i} does not match its series`);
    }
  }
}

/** Creates a scheduler reading `now` from `clock`. */
export function createScheduler(clock: ClockView, opts?: SchedulerOptions): DesScheduler {
  return new DesScheduler(clock, opts);
}
