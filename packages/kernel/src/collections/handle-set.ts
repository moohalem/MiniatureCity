/**
 * A set of handles with history-independent iteration (SIMULATION_DESIGN.md §7.2).
 *
 * Membership is a bitset over slot indices and the member's generation is kept in a dense
 * per-index column, so `add`, `has` and `delete` are O(1) and stale handles are rejected.
 * Iteration is always in ascending slot index, whatever order handles were added or removed in,
 * so two runs that reach the same membership iterate identically.
 */
import { requireRange } from '../errors.js';
import { handleGen, handleIndex, makeHandle, MAX_INDEX, type Handle } from '../ids.js';

/** Largest capacity: 2^24 slots, i.e. every usable handle index 0..MAX_INDEX in whole 32-bit words. */
export const HANDLE_SET_MAX_CAPACITY = 0x100_0000;
const MAX_WORDS = HANDLE_SET_MAX_CAPACITY / 32;

export class HandleSet<T extends string> {
  #bits: Uint32Array;
  #gens: Uint8Array;
  #size = 0;

  /**
   * @param initialCapacity slots to preallocate: a safe integer in 0..HANDLE_SET_MAX_CAPACITY
   *   (rounded up to a multiple of 32, at least 32). Throws `KernelError('range')` otherwise.
   */
  constructor(initialCapacity = 64) {
    requireRange(
      Number.isSafeInteger(initialCapacity) && initialCapacity >= 0 && initialCapacity <= HANDLE_SET_MAX_CAPACITY,
      `HandleSet capacity must be an integer in 0..${HANDLE_SET_MAX_CAPACITY}: ${initialCapacity}`,
    );
    const cap = Math.max(32, initialCapacity);
    this.#bits = new Uint32Array(Math.ceil(cap / 32));
    this.#gens = new Uint8Array(this.#bits.length * 32);
  }

  get size(): number {
    return this.#size;
  }

  /** Slot capacity currently allocated (grows by doubling). */
  get capacity(): number {
    return this.#gens.length;
  }

  #ensure(index: number): void {
    if (index < this.#gens.length) return;
    let words = this.#bits.length;
    while (words * 32 <= index) words *= 2;
    if (words > MAX_WORDS) words = MAX_WORDS;
    const bits = new Uint32Array(words);
    bits.set(this.#bits);
    const gens = new Uint8Array(words * 32);
    gens.set(this.#gens);
    this.#bits = bits;
    this.#gens = gens;
  }

  #word(index: number): number {
    return this.#bits[index >>> 5] ?? 0;
  }

  /**
   * Adds `h`. Returns false if it was already present. A handle with another generation in the same
   * slot replaces it. Throws `KernelError('range')` for `NULL_HANDLE` or any handle whose index is
   * the reserved slot above `MAX_INDEX`.
   */
  add(h: Handle<T>): boolean {
    const i = handleIndex(h);
    requireRange(i <= MAX_INDEX, `cannot add a null or invalid handle to HandleSet: 0x${(h >>> 0).toString(16)}`);
    this.#ensure(i);
    const mask = 1 << (i & 31);
    const w = this.#word(i);
    if ((w & mask) !== 0) {
      if (this.#gens[i] === handleGen(h)) return false;
      this.#gens[i] = handleGen(h);
      return true;
    }
    this.#bits[i >>> 5] = w | mask;
    this.#gens[i] = handleGen(h);
    this.#size += 1;
    return true;
  }

  has(h: Handle<T>): boolean {
    const i = handleIndex(h);
    if (i >= this.#gens.length) return false;
    return (this.#word(i) & (1 << (i & 31))) !== 0 && this.#gens[i] === handleGen(h);
  }

  /** Removes `h` if present with the same generation. */
  delete(h: Handle<T>): boolean {
    if (!this.has(h)) return false;
    const i = handleIndex(h);
    this.#bits[i >>> 5] = this.#word(i) & ~(1 << (i & 31));
    this.#size -= 1;
    return true;
  }

  clear(): void {
    this.#bits.fill(0);
    this.#size = 0;
  }

  /** Calls `fn` for every member in ascending slot index. Do not mutate the set during iteration. */
  forEach(fn: (h: Handle<T>) => void): void {
    const bits = this.#bits;
    for (let w = 0; w < bits.length; w++) {
      let word = bits[w] ?? 0;
      while (word !== 0) {
        const bit = 31 - Math.clz32(word & -word);
        const i = (w << 5) | bit;
        fn(makeHandle<T>(i, this.#gens[i] ?? 0));
        word &= word - 1;
      }
    }
  }

  /** Members in ascending slot index. */
  toArray(): Handle<T>[] {
    const out: Handle<T>[] = [];
    this.forEach((h) => out.push(h));
    return out;
  }

  [Symbol.iterator](): IterableIterator<Handle<T>> {
    return this.toArray()[Symbol.iterator]();
  }
}
