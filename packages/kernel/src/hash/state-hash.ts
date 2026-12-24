/**
 * State hashing over a sealed `StoreRegistry` (SIMULATION_DESIGN.md §7.4, PHASE_0_PLAN.md §4.6).
 *
 * Every store segment (data columns, then structural columns; only the used range) is hashed with
 * xxHash32. Each segment becomes a record of four u32 words `(domainId, storeId, segmentId,
 * segmentHash)` in registry order. A domain's hash is xxHash32 over its records; the global hash is
 * xxHash32 over all records followed by one record `(0xFFFFFFFF, k, 0, value)` per extra contributor
 * `k` (scheduler state, message seq, command cursor, clock: added by the host in PR D/G).
 *
 * Guarantees:
 * - Same logical store contents → same hash, whatever the capacities, growth history or the
 *   memory addresses involved (capacity slack is never hashed).
 * - Freed table rows and released arena ranges are zeroed, and the structural columns (generations,
 *   live flags, free list, arena block lengths) are hashed, so two states hash equal only if every
 *   future `alloc`/`push` would behave the same too.
 * Limitations: a 32-bit hash, so distinct states collide with probability ~2^-32 per comparison;
 * the free-list order is part of the state, so two tables with the same live rows but different
 * free orders hash differently (by design: their next handles differ).
 */
import { DetMap } from '../collections/det-map.js';
import type { StoreRegistry } from '../store/registry.js';
import type { RawF64Segment } from '../store/segments.js';
import { xxhash32, xxhash32F64, xxhash32Words } from './xxhash32.js';

export interface HashContributor {
  /** For diagnostics only; the contributor's position in the list is what is hashed. */
  readonly name: string;
  /** An unsigned 32-bit digest of the contributor's state. */
  hash(): number;
}

/** Read-only face of a `DetMap` (iteration in domain registry order). */
export type ReadonlyDetMap<K extends string | number, V> = Pick<
  DetMap<K, V>,
  'size' | 'get' | 'has' | 'keys' | 'values' | 'entries' | 'forEach' | typeof Symbol.iterator
>;

export interface StateHash {
  readonly global: number;
  /** Domain name → domain hash, iterating in registry order. */
  readonly perDomain: ReadonlyDetMap<string, number>;
}

/**
 * Per-segment hashes of one store, in `segmentNames` order. f64 data segments are hashed raw with
 * `xxhash32F64`, which canonicalizes NaN while hashing (same value as hashing the canonical bytes,
 * without a separate scan or copy; Phase 1 PR 0).
 */
export function hashStoreSegments(store: { forEachSegment(fn: (s: number, b: Uint8Array) => void, f64?: RawF64Segment): void }, out: number[]): void {
  out.length = 0;
  store.forEachSegment(
    (s, bytes) => {
      out[s] = xxhash32(bytes);
    },
    (s, col, count) => {
      out[s] = xxhash32F64(col, count);
    },
  );
}

export function hashState(registry: StoreRegistry, extras: readonly HashContributor[] = []): StateHash {
  const stores = registry.stores();
  const domains = registry.domains();
  let total = 0;
  for (const s of stores) total += s.store.segmentNames.length;
  const records = new Uint32Array((total + extras.length) * 4);
  const domainStart = new Uint32Array(domains.length + 1);
  let r = 0;
  const seg: number[] = [];
  let lastDomain = -1;
  for (const s of stores) {
    while (lastDomain < s.domainId) domainStart[++lastDomain] = r;
    hashStoreSegments(s.store, seg);
    seg.forEach((h, segmentId) => {
      records[r++] = s.domainId;
      records[r++] = s.storeId;
      records[r++] = segmentId;
      records[r++] = h;
    });
  }
  while (lastDomain < domains.length) domainStart[++lastDomain] = r;
  const perDomain = new DetMap<string, number>();
  domains.forEach((name, d) => {
    perDomain.set(name, xxhash32Words(records.subarray(domainStart[d] ?? 0, domainStart[d + 1] ?? 0)));
  });
  extras.forEach((c, k) => {
    records[r++] = 0xffff_ffff;
    records[r++] = k;
    records[r++] = 0;
    records[r++] = c.hash() >>> 0;
  });
  return { global: xxhash32Words(records), perDomain };
}
