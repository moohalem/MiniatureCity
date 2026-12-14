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
}
