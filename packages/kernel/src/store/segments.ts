/**
 * What hashing, the ownership audit and (in PR E) snapshots see of a store: an ordered list of byte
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
  /** Calls `fn(segmentIndex, bytes)` for every segment, in `segmentNames` order. */
  forEachSegment(fn: (segment: number, bytes: Uint8Array) => void): void;
}
