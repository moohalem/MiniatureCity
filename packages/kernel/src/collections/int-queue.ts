/**
 * FIFO queue of safe integers on a growable ring buffer. Iteration is front to back.
 * Values are stored as float64, so any safe integer (including u32 handles) round-trips exactly.
 */
import { KernelError, requireRange } from '../errors.js';

export class IntQueue {
  #buf: Float64Array;
  #head = 0;
  #size = 0;

  constructor(initialCapacity = 16) {
    this.#buf = new Float64Array(Math.max(4, initialCapacity));
  }

  get size(): number {
    return this.#size;
  }
  get capacity(): number {
    return this.#buf.length;
  }

  push(value: number): void {
    requireRange(Number.isSafeInteger(value), `IntQueue accepts safe integers only, got ${value}`);
    if (this.#size === this.#buf.length) this.#grow();
    this.#buf[(this.#head + this.#size) % this.#buf.length] = value;
    this.#size += 1;
  }

  /** Removes and returns the front value. Throws on an empty queue. */
  shift(): number {
    if (this.#size === 0) throw new KernelError('state', 'IntQueue.shift on empty queue');
    const v = this.#buf[this.#head] ?? 0;
    this.#head = (this.#head + 1) % this.#buf.length;
    this.#size -= 1;
    return v;
  }

  /** The front value, or undefined when empty. */
  peek(): number | undefined {
    return this.#size === 0 ? undefined : this.#buf[this.#head];
  }

  /** The i-th value from the front (0 = front). */
  at(i: number): number | undefined {
    if (!Number.isInteger(i) || i < 0 || i >= this.#size) return undefined;
    return this.#buf[(this.#head + i) % this.#buf.length];
  }

  clear(): void {
    this.#head = 0;
    this.#size = 0;
  }

  toArray(): number[] {
    const out = new Array<number>(this.#size);
    for (let i = 0; i < this.#size; i++) out[i] = this.#buf[(this.#head + i) % this.#buf.length] ?? 0;
    return out;
  }

  [Symbol.iterator](): IterableIterator<number> {
    return this.toArray()[Symbol.iterator]();
  }

  #grow(): void {
    const next = new Float64Array(this.#buf.length * 2);
    for (let i = 0; i < this.#size; i++) next[i] = this.#buf[(this.#head + i) % this.#buf.length] ?? 0;
    this.#buf = next;
    this.#head = 0;
  }
}
