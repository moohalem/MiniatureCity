/**
 * Recurring series (`Scheduler.every`). Each live series has exactly one pending occurrence; when
 * that occurrence is popped, the next one (`time + period`) is scheduled before the handler runs,
 * so a handler can stop its own series with `cancelRecurring`.
 */
import { KernelError } from '../errors.js';
import { MAX_INDEX } from '../ids.js';

export class RecurringTable {
  readonly period: number[] = [];
  readonly phase: number[] = [];
  readonly kind: number[] = [];
  readonly target: number[] = [];
  readonly order: number[] = [];
  readonly gen: number[] = [];
  readonly live: boolean[] = [];
  /** Handle of the pending occurrence. */
  readonly pending: number[] = [];
  readonly #free: number[] = [];
  #count = 0;

  get count(): number {
    return this.#count;
  }
  get highWater(): number {
    return this.live.length;
  }

  alloc(): number {
    const reused = this.#free.pop();
    if (reused !== undefined) {
      this.live[reused] = true;
      this.#count += 1;
      return reused;
    }
    const i = this.live.length;
    if (i > MAX_INDEX) throw new KernelError('overflow', 'too many recurring series');
    this.period.push(0);
    this.phase.push(0);
    this.kind.push(0);
    this.target.push(0);
    this.order.push(0);
    this.gen.push(0);
    this.pending.push(0);
    this.live.push(true);
    this.#count += 1;
    return i;
  }

  release(i: number): void {
    this.live[i] = false;
    this.gen[i] = ((this.gen[i] ?? 0) + 1) & 0xff;
    this.period[i] = 0;
    this.phase[i] = 0;
    this.kind[i] = 0;
    this.target[i] = 0;
    this.order[i] = 0;
    this.pending[i] = 0;
    this.#free.push(i);
    this.#count -= 1;
  }

  /** The free list, bottom to top (a copy; snapshot export). */
  freeList(): Uint32Array {
    return Uint32Array.from(this.#free);
  }

  /** Replaces every series (snapshot restore, validated by the scheduler). */
  load(s: RecurringColumns): void {
    const n = s.live.length;
    for (const a of [this.period, this.phase, this.kind, this.target, this.order, this.gen, this.pending]) a.length = 0;
    this.live.length = 0;
    let count = 0;
    for (let i = 0; i < n; i++) {
      this.period.push(s.period[i] ?? 0);
      this.phase.push(s.phase[i] ?? 0);
      this.kind.push(s.kind[i] ?? 0);
      this.target.push(s.target[i] ?? 0);
      this.order.push(s.order[i] ?? 0);
      this.gen.push(s.gen[i] ?? 0);
      this.pending.push(s.pending[i] ?? 0);
      this.live.push(s.live[i] === 1);
      if (s.live[i] === 1) count += 1;
    }
    this.#free.length = 0;
    for (const i of s.free) this.#free.push(i);
    this.#count = count;
  }
}

/** Recurring series over `[0, highWater)` plus the free list (snapshot form). */
export interface RecurringColumns {
  readonly period: Float64Array;
  readonly phase: Float64Array;
  readonly kind: Uint16Array;
  readonly target: Uint32Array;
  readonly order: Uint16Array;
  readonly gen: Uint8Array;
  /** 1 for a live series, 0 for a free slot. */
  readonly live: Uint8Array;
  /** Handle of the pending occurrence (0 for a free slot). */
  readonly pending: Uint32Array;
  /** Free slots, bottom to top. */
  readonly free: Uint32Array;
}
