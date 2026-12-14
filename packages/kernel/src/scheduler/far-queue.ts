/**
 * Far queue: a calendar of buckets of width `bucket` (default one game hour) for events beyond the
 * heap's horizon (SIMULATION_DESIGN.md §3.2). Buckets are kept in ascending key order and each
 * bucket keeps its slots in insertion order, so migration into the heap is deterministic; since the
 * heap orders by the total key `(time, order, seq)`, the pop sequence is identical to a heap-only
 * scheduler (property-tested).
 */
import { DetMap } from '../collections/det-map.js';

export class FarQueue {
  readonly bucket: number;
  readonly #buckets = new DetMap<number, number[]>();
  /** Bucket keys in ascending order. */
  readonly #keys: number[] = [];
  #size = 0;

  constructor(bucket: number) {
    this.bucket = bucket;
  }

  get size(): number {
    return this.#size;
  }

  keyOf(time: number): number {
    return Math.floor(time / this.bucket);
  }

  add(key: number, slot: number): void {
    let list = this.#buckets.get(key);
    if (list === undefined) {
      list = [];
      this.#buckets.set(key, list);
      let lo = 0;
      let hi = this.#keys.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if ((this.#keys[mid] ?? 0) < key) lo = mid + 1;
        else hi = mid;
      }
      this.#keys.splice(lo, 0, key);
    }
    list.push(slot);
    this.#size += 1;
  }

  /** Smallest bucket key, or +Infinity when empty. */
  minKey(): number {
    return this.#keys.length > 0 ? (this.#keys[0] ?? Infinity) : Infinity;
  }

  /** Removes and returns the slots of the smallest bucket, in insertion order. */
  takeMin(): number[] {
    const key = this.#keys.shift();
    if (key === undefined) return [];
    const list = this.#buckets.get(key) ?? [];
    this.#buckets.delete(key);
    this.#size -= list.length;
    return list;
  }

  /** Buckets in ascending key order, each with its slots in insertion order (copies; snapshot export). */
  buckets(): { readonly key: number; readonly slots: Uint32Array }[] {
    return this.#keys.map((key) => ({ key, slots: Uint32Array.from(this.#buckets.get(key) ?? []) }));
  }

  /** Replaces every bucket (snapshot restore; keys ascending and non-empty, validated by the caller). */
  load(buckets: readonly { readonly key: number; readonly slots: Uint32Array }[]): void {
    this.#buckets.clear();
    this.#keys.length = 0;
    this.#size = 0;
    for (const b of buckets) {
      this.#buckets.set(b.key, Array.from(b.slots));
      this.#keys.push(b.key);
      this.#size += b.slots.length;
    }
  }
}
