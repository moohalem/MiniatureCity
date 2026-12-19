/**
 * Canonical NaN for every byte encoding of f64 state (post-merge audit O2; Phase 1 plan PR 0).
 *
 * IEEE-754 has many NaN bit patterns (sign bit, quiet bit, 51 payload bits). Arithmetic that
 * creates a NaN (`0 / 0`, `Infinity - Infinity`, …) lets the CPU choose the bits: x86-64 produces
 * `0xfff8000000000000`, ARM64 `0x7ff8000000000000` (PHASE_0_PLAN §9.8 K12). ECMAScript also leaves
 * the bits written by `Float64Array` stores and `DataView.setFloat64` implementation-defined for
 * NaN. JavaScript code cannot observe the difference numerically, but hashing and snapshots read
 * raw bytes, so without canonicalization the same simulation would hash and save differently on
 * different machines.
 *
 * Rule: wherever the kernel turns f64 values into bytes for a hash or a snapshot, every NaN is
 * written as `CANONICAL_NAN_BITS` = `0x7ff8000000000000` (positive sign, quiet bit, zero payload;
 * the bits V8 uses for the `NaN` constant). All other values, including `-0`, subnormals and
 * ±Infinity, keep their exact bits. The bits are written explicitly through u32 words, never by
 * storing a NaN number, so the result does not depend on the engine's NaN store behaviour.
 */
import { requireRange } from '../errors.js';

/** High u32 word (little-endian index 1) of the canonical NaN. */
export const CANONICAL_NAN_HI = 0x7ff8_0000;
/** Low u32 word (little-endian index 0) of the canonical NaN. */
export const CANONICAL_NAN_LO = 0;
/** The canonical NaN as a 64-bit pattern (for documentation and tests). */
export const CANONICAL_NAN_BITS = 0x7ff8_0000_0000_0000n;

/** True when the u32 words `(lo, hi)` encode a NaN other than the canonical one. */
function nonCanonicalNaN(lo: number, hi: number): boolean {
  return (hi & 0x7ff0_0000) === 0x7ff0_0000 && ((hi & 0x000f_ffff) !== 0 || lo !== 0) && !(hi === CANONICAL_NAN_HI && lo === CANONICAL_NAN_LO);
}

/** Index of the first NaN in `[from, count)`, or -1. Kept minimal: it is the hot loop. */
function firstNaN(col: Float64Array, from: number, count: number): number {
  for (let i = from; i < count; i++) {
    const v = col[i] as number;
    if (v !== v) return i;
  }
  return -1;
}

/** Index of the first element in `[0, count)` whose bits are a non-canonical NaN, or -1. */
function firstNonCanonical(col: Float64Array, count: number): number {
  let words: Uint32Array | undefined;
  for (let i = firstNaN(col, 0, count); i >= 0; i = firstNaN(col, i + 1, count)) {
    words ??= new Uint32Array(col.buffer, col.byteOffset, col.length * 2);
    if (nonCanonicalNaN(words[2 * i] as number, words[2 * i + 1] as number)) return i;
  }
  return -1;
}

/**
 * The little-endian bytes of `col[0, count)` with every NaN canonical. Returns a view of the
 * column's own memory (no copy) when it holds no non-canonical NaN, and a canonicalized copy
 * otherwise, so the column itself is never modified. Relies on the little-endian platform that
 * kernel/hash asserts at load.
 */
export function canonicalF64Bytes(col: Float64Array, count: number): Uint8Array {
  requireRange(Number.isInteger(count) && count >= 0 && count <= col.length, `f64 range out of bounds: ${count}`);
  const view = new Uint8Array(col.buffer, col.byteOffset, count * 8);
  const first = firstNonCanonical(col, count);
  if (first < 0) return view;
  const out = view.slice();
  canonicalizeNaNsInBytes(out, first);
  return out;
}

/** Rewrites, in place, every NaN in `col[0, count)` to the canonical bits. Returns how many changed. */
export function canonicalizeNaNs(col: Float64Array, count: number = col.length): number {
  requireRange(Number.isInteger(count) && count >= 0 && count <= col.length, `f64 range out of bounds: ${count}`);
  const first = firstNonCanonical(col, count);
  if (first < 0) return 0;
  return canonicalizeNaNsInBytes(new Uint8Array(col.buffer, col.byteOffset, count * 8), first);
}

function canonicalizeNaNsInBytes(bytes: Uint8Array, from: number): number {
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >>> 2);
  let changed = 0;
  for (let i = from; 2 * i + 1 < words.length; i++) {
    if (nonCanonicalNaN(words[2 * i] as number, words[2 * i + 1] as number)) {
      words[2 * i] = CANONICAL_NAN_LO;
      words[2 * i + 1] = CANONICAL_NAN_HI;
      changed++;
    }
  }
  return changed;
}

/**
 * Writes `v` as little-endian binary64 at `offset` of `view`, with NaN written as the canonical
 * bits (explicit words, independent of `DataView.setFloat64`'s NaN behaviour).
 */
export function setCanonicalFloat64(view: DataView, offset: number, v: number): void {
  if (v !== v) {
    view.setUint32(offset, CANONICAL_NAN_LO, true);
    view.setUint32(offset + 4, CANONICAL_NAN_HI, true);
  } else {
    view.setFloat64(offset, v, true);
  }
}
