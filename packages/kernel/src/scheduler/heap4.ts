/**
 * 4-ary min-heap of arena slots keyed by `(time, order, seq)` (SIMULATION_DESIGN.md §3.2). The key
 * is a total order because `seq` is unique, so the pop sequence is a pure function of the keys,
 * independent of insertion order or heap layout.
 */
import type { EventArena } from './arena.js';

export class Heap4 {
  #a: Uint32Array = new Uint32Array(64);
  #n = 0;
  readonly #arena: EventArena;

  constructor(arena: EventArena) {
    this.#arena = arena;
  }

  get size(): number {
    return this.#n;
  }

  /** Slot at the top, or -1 when empty. */
  peek(): number {
    return this.#n > 0 ? (this.#a[0] ?? 0) : -1;
  }

  /** True if slot `x` sorts before slot `y`. */
  less(x: number, y: number): boolean {
    const ar = this.#arena;
    const tx = ar.time[x] ?? 0;
    const ty = ar.time[y] ?? 0;
    if (tx !== ty) return tx < ty;
    const ox = ar.order[x] ?? 0;
    const oy = ar.order[y] ?? 0;
    if (ox !== oy) return ox < oy;
    return (ar.seq[x] ?? 0) < (ar.seq[y] ?? 0);
  }

  push(slot: number): void {
    if (this.#n === this.#a.length) {
      const next = new Uint32Array(this.#a.length * 2);
      next.set(this.#a);
      this.#a = next;
    }
    const a = this.#a;
    let i = this.#n++;
    while (i > 0) {
      const p = (i - 1) >> 2;
      const ps = a[p] ?? 0;
      if (!this.less(slot, ps)) break;
      a[i] = ps;
      i = p;
    }
    a[i] = slot;
  }

  pop(): number {
    const a = this.#a;
    const top = a[0] ?? 0;
    const n = --this.#n;
    if (n === 0) return top;
    const last = a[n] ?? 0;
    let i = 0;
    for (;;) {
      const c = 4 * i + 1;
      if (c >= n) break;
      let best = c;
      const end = Math.min(c + 4, n);
      for (let k = c + 1; k < end; k++) if (this.less(a[k] ?? 0, a[best] ?? 0)) best = k;
      const bs = a[best] ?? 0;
      if (!this.less(bs, last)) break;
      a[i] = bs;
      i = best;
    }
    a[i] = last;
    return top;
  }

  /** Replaces the heap with `slots` in heap-array order (snapshot restore; the caller validated it). */
  load(slots: Uint32Array): void {
    const a = new Uint32Array(Math.max(64, slots.length));
    a.set(slots);
    this.#a = a;
    this.#n = slots.length;
  }

  /** Slots in heap-array order (for hashing/serialization; not sorted). */
  slots(): Uint32Array {
    return this.#a.subarray(0, this.#n);
  }
}
