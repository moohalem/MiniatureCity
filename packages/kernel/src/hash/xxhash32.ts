/**
 * xxHash32 (Yann Collet, BSD-2-Clause; reference: xxhash.h XXH32), implemented in-house in plain
 * integer arithmetic (SIMULATION_DESIGN.md §7.4, plan §9 D8: the kernel's only hash algorithm).
 * Bytes are read little-endian as the specification defines, so the result is the same on every
 * platform; hashing typed-array columns through their bytes additionally needs a little-endian
 * platform, which is asserted when this module loads.
 */
import { KernelError, requireRange } from '../errors.js';
import { CANONICAL_NAN_HI, CANONICAL_NAN_LO } from './nan.js';

const P1 = 0x9e37_79b1;
const P2 = 0x85eb_ca77;
const P3 = 0xc2b2_ae3d;
const P4 = 0x27d4_eb2f;
const P5 = 0x1656_67b1;

if (new Uint8Array(new Uint32Array([0x0102_0304]).buffer)[0] !== 0x04) {
  throw new KernelError('state', 'kernel/hash requires a little-endian platform');
}

function rotl(x: number, r: number): number {
  return (x << r) | (x >>> (32 - r));
}

function round(acc: number, lane: number): number {
  return Math.imul(rotl((acc + Math.imul(lane, P2)) | 0, 13), P1);
}

function read32(b: Uint8Array, i: number): number {
  return (b[i] ?? 0) | ((b[i + 1] ?? 0) << 8) | ((b[i + 2] ?? 0) << 16) | ((b[i + 3] ?? 0) << 24);
}

/** XXH32 of `bytes` with `seed` (default 0). Returns an unsigned 32-bit integer. */
export function xxhash32(bytes: Uint8Array, seed = 0): number {
  const len = bytes.length;
  let i = 0;
  let h: number;
  if (len >= 16) {
    let v1 = (seed + P1 + P2) | 0;
    let v2 = (seed + P2) | 0;
    let v3 = seed | 0;
    let v4 = (seed - P1) | 0;
    const limit = len - 16;
    while (i <= limit) {
      v1 = round(v1, read32(bytes, i));
      v2 = round(v2, read32(bytes, i + 4));
      v3 = round(v3, read32(bytes, i + 8));
      v4 = round(v4, read32(bytes, i + 12));
      i += 16;
    }
    h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) | 0;
  } else {
    h = (seed + P5) | 0;
  }
  h = (h + len) | 0;
  while (i + 4 <= len) {
    h = Math.imul(rotl((h + Math.imul(read32(bytes, i), P3)) | 0, 17), P4);
    i += 4;
  }
  while (i < len) {
    h = Math.imul(rotl((h + Math.imul(bytes[i] ?? 0, P5)) | 0, 11), P1);
    i += 1;
  }
  h ^= h >>> 15;
  h = Math.imul(h, P2);
  h ^= h >>> 13;
  h = Math.imul(h, P3);
  h ^= h >>> 16;
  return h >>> 0;
}

/** XXH32 of a sequence of unsigned 32-bit words (their little-endian bytes). */
export function xxhash32Words(words: Uint32Array, seed = 0): number {
  return xxhash32(new Uint8Array(words.buffer, words.byteOffset, words.byteLength), seed);
}

/**
 * XXH32 of the little-endian bytes of `col[0, count)` with every NaN replaced by the canonical
 * NaN `0x7ff8000000000000` (see `nan.ts`). Always equal to
 * `xxhash32(canonicalF64Bytes(col, count), seed)`, but computed in one pass without building the
 * canonical bytes: each element's two u32 words are loaded once, and a NaN (exponent all ones,
 * mantissa non-zero) is swapped for the canonical words before it enters the hash. The column is
 * never modified. Phase 1 PR 0: a separate NaN scan before hashing cost ~12% of `hash-50k`.
 */
export function xxhash32F64(col: Float64Array, count: number, seed = 0): number {
  requireRange(Number.isInteger(count) && count >= 0 && count <= col.length, `f64 range out of bounds: ${count}`);
  const w = new Uint32Array(col.buffer, col.byteOffset, count * 2);
  const nw = count * 2;
  const len = count * 8;
  let i = 0;
  let h: number;
  // Words are read as int32 (`| 0`) so the loop stays in integer representation whether or not a
  // NaN is swapped in (mixing uint32 loads with small-integer constants made V8 fall back to
  // doubles: about 10% slower on columns holding NaNs).
  if (len >= 16) {
    let v1 = (seed + P1 + P2) | 0;
    let v2 = (seed + P2) | 0;
    let v3 = seed | 0;
    let v4 = (seed - P1) | 0;
    const limit = nw - 4;
    while (i <= limit) {
      let a0 = (w[i] as number) | 0;
      let a1 = (w[i + 1] as number) | 0;
      let b0 = (w[i + 2] as number) | 0;
      let b1 = (w[i + 3] as number) | 0;
      if ((a1 & 0x7ff0_0000) === 0x7ff0_0000 && ((a1 & 0x000f_ffff) | a0) !== 0) {
        a0 = CANONICAL_NAN_LO;
        a1 = CANONICAL_NAN_HI;
      }
      if ((b1 & 0x7ff0_0000) === 0x7ff0_0000 && ((b1 & 0x000f_ffff) | b0) !== 0) {
        b0 = CANONICAL_NAN_LO;
        b1 = CANONICAL_NAN_HI;
      }
      v1 = round(v1, a0);
      v2 = round(v2, a1);
      v3 = round(v3, b0);
      v4 = round(v4, b1);
      i += 4;
    }
    h = (rotl(v1, 1) + rotl(v2, 7) + rotl(v3, 12) + rotl(v4, 18)) | 0;
  } else {
    h = (seed + P5) | 0;
  }
  h = (h + len) | 0;
  // At most one element (two words) is left: an odd count after the 16-byte stripes.
  while (i < nw) {
    let lo = (w[i] as number) | 0;
    let hi = (w[i + 1] as number) | 0;
    if ((hi & 0x7ff0_0000) === 0x7ff0_0000 && ((hi & 0x000f_ffff) | lo) !== 0) {
      lo = CANONICAL_NAN_LO;
      hi = CANONICAL_NAN_HI;
    }
    h = Math.imul(rotl((h + Math.imul(lo, P3)) | 0, 17), P4);
    h = Math.imul(rotl((h + Math.imul(hi, P3)) | 0, 17), P4);
    i += 2;
  }
  h ^= h >>> 15;
  h = Math.imul(h, P2);
  h ^= h >>> 13;
  h = Math.imul(h, P3);
  h ^= h >>> 16;
  return h >>> 0;
}
