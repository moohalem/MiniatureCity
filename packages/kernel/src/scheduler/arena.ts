/**
 * Event arena: SoA columns for scheduled events (PHASE_0_PLAN.md §4.4). Slot index + generation
 * form the `EventHandle`. Slot states: FREE → PENDING (scheduled) → CANCELLED (cancel bumped the
 * generation; still referenced by the heap or far queue until it is skipped) → FREE.
 * A popped (consumed) event goes straight back to FREE with a generation bump.
 */
import { KernelError } from '../errors.js';
import { MAX_INDEX } from '../ids.js';

export const FREE = 0;
export const PENDING = 1;
export const CANCELLED = 2;

/** Every usable handle index. */
export const MAX_EVENTS = MAX_INDEX + 1;

export class EventArena {
  time: Float64Array;
  order: Uint16Array;
  seq: Float64Array;
  kind: Uint16Array;
  target: Uint32Array;
  arg: Uint32Array;
  /** Recurring series handle, or 0xFFFFFFFF for one-shot events. */
  rec: Uint32Array;
  gen: Uint8Array;
  state: Uint8Array;
  #free: Uint32Array;
  #freeTop = 0;
  #highWater = 0;
  readonly maxEvents: number;

  constructor(initialCapacity: number, maxEvents: number) {
    this.maxEvents = maxEvents;
    const cap = Math.min(maxEvents, Math.max(16, initialCapacity));
    this.time = new Float64Array(cap);
    this.order = new Uint16Array(cap);
    this.seq = new Float64Array(cap);
    this.kind = new Uint16Array(cap);
    this.target = new Uint32Array(cap);
    this.arg = new Uint32Array(cap);
    this.rec = new Uint32Array(cap);
    this.gen = new Uint8Array(cap);
    this.state = new Uint8Array(cap);
    this.#free = new Uint32Array(cap);
  }

  get capacity(): number {
    return this.state.length;
  }
  get highWater(): number {
    return this.#highWater;
  }

  alloc(): number {
    if (this.#freeTop > 0) {
      this.#freeTop -= 1;
      return this.#free[this.#freeTop] ?? 0;
    }
    if (this.#highWater >= this.maxEvents) {
      throw new KernelError('overflow', `scheduler is full (${this.maxEvents} events)`);
    }
    const i = this.#highWater;
    if (i >= this.capacity) this.#grow();
    this.#highWater += 1;
    return i;
  }

  /** Returns slot `i` to the free list with a generation bump (unless already bumped by cancel). */
  release(i: number, bump: boolean): void {
    if (bump) this.gen[i] = ((this.gen[i] ?? 0) + 1) & 0xff;
    this.state[i] = FREE;
    this.time[i] = 0;
    this.order[i] = 0;
    this.seq[i] = 0;
    this.kind[i] = 0;
    this.target[i] = 0;
    this.arg[i] = 0;
    this.rec[i] = 0;
    this.#free[this.#freeTop] = i;
    this.#freeTop += 1;
  }

  #grow(): void {
    const cap = Math.min(this.maxEvents, this.capacity * 2);
    const g = <A extends Float64Array | Uint16Array | Uint32Array | Uint8Array>(a: A): A => {
      const n = new (a.constructor as new (len: number) => A)(cap);
      n.set(a as never);
      return n;
    };
    this.time = g(this.time);
    this.order = g(this.order);
    this.seq = g(this.seq);
    this.kind = g(this.kind);
    this.target = g(this.target);
    this.arg = g(this.arg);
    this.rec = g(this.rec);
    this.gen = g(this.gen);
    this.state = g(this.state);
    this.#free = g(this.#free);
  }
}
