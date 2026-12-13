/**
 * A map whose iteration order is deterministic by construction (SIMULATION_DESIGN.md §7.2).
 *
 * Order rule: entries iterate in the order their keys were inserted; `set` on an existing key keeps
 * its position; `delete` removes it, and a later `set` appends it at the end. The order is therefore
 * a pure function of the sequence of operations, independent of hashing, object identity or GC.
 * Keys are restricted to numbers and strings, which compare by value.
 *
 * This is one of the few places allowed to build on `Map` (lint: kernel-collections), because the
 * ECMAScript spec defines `Map` iteration as insertion order.
 */
export type DetKey = number | string;

export class DetMap<K extends DetKey, V> {
  readonly #m = new Map<K, V>();

  get size(): number {
    return this.#m.size;
  }
  has(key: K): boolean {
    return this.#m.has(key);
  }
  get(key: K): V | undefined {
    return this.#m.get(key);
  }
  set(key: K, value: V): this {
    this.#m.set(key, value);
    return this;
  }
  delete(key: K): boolean {
    return this.#m.delete(key);
  }
  clear(): void {
    this.#m.clear();
  }
  keys(): IterableIterator<K> {
    return this.#m.keys();
  }
  values(): IterableIterator<V> {
    return this.#m.values();
  }
  entries(): IterableIterator<[K, V]> {
    return this.#m.entries();
  }
  [Symbol.iterator](): IterableIterator<[K, V]> {
    return this.#m.entries();
  }
  forEach(fn: (value: V, key: K) => void): void {
    for (const [k, v] of this.#m) fn(v, k);
  }
}
