import { requireRange } from '../errors.js';

/** Receives an f64 data segment uncopied: the live column (do not modify it) and its used length. */
export type RawF64Segment = (segment: number, col: Float64Array, count: number) => void;

/**
 * What hashing, the ownership audit and snapshots see of a store: an ordered list of byte
 * segments. Only the used range is exposed, never capacity slack, so two stores with the same
 * logical state produce the same segments whatever their capacity or growth history
 * (PHASE_0_PLAN.md T2.2).
 */
export interface StoreSegments {
  /** Store name: a table's schema name or an arena's name. Unique in its registry. */
  readonly name: string;
  /** Owning domain. */
  readonly owner: string;
  /** Segment names in a fixed order: data columns first, then structural `$` columns. */
  readonly segmentNames: readonly string[];
  /**
   * Calls `fn(segmentIndex, bytes)` for every segment, in `segmentNames` order. f64 data segments
   * are passed with every NaN canonical (Phase 1 PR 0). When `f64` is given, f64 data segments go
   * to it instead, as the raw column and its used length, and the caller is responsible for
   * canonical NaN (state hashing does this in one pass with `xxhash32F64`).
   */
  forEachSegment(fn: (segment: number, bytes: Uint8Array) => void, f64?: RawF64Segment): void;
  /**
   * Snapshot restore: validates segments in `segmentNames` order (as `forEachSegment` produced
   * them) and returns a function that installs them; nothing changes before it is called. Throws
   * `KernelError('range')` for a state the store could not have reached.
   */
  prepareRestore(segments: readonly Uint8Array[]): () => void;
}

/**
 * Copies `count` elements' worth of little-endian bytes into the start of `target` (snapshot
 * restore; the kernel asserts a little-endian platform in kernel/hash). Throws
 * `KernelError('range')` unless `bytes` holds exactly `count` elements.
 */
export function copyBytes(
  target: Uint8Array | Uint16Array | Uint32Array | Int32Array | Float64Array,
  bytes: Uint8Array,
  count: number,
  what: string,
): void {
  const n = count * target.BYTES_PER_ELEMENT;
  requireRange(count <= target.length && bytes.length === n, `${what}: expected ${n} bytes, got ${bytes.length}`);
  new Uint8Array(target.buffer, target.byteOffset, n).set(bytes);
}
