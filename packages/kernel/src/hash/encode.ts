/**
 * Explicit little-endian encodings for hash inputs built from values (not from store columns).
 * Byte order is fixed here, independent of the platform's typed-array byte order. (Store columns
 * are hashed through their native bytes without copying; that path relies on the little-endian
 * assertion in `xxhash32.ts`, PHASE_0_PLAN §4.6.)
 */
import { setCanonicalFloat64 } from './nan.js';

/** UTF-16 code units of `text`, each written low byte first. */
export function utf16leBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    const u = text.charCodeAt(i);
    out[2 * i] = u & 0xff;
    out[2 * i + 1] = u >>> 8;
  }
  return out;
}

/**
 * IEEE-754 binary64 encodings of `values`, each little-endian. Every NaN is written as the
 * canonical `0x7ff8000000000000` (see `nan.ts`); all other values, `-0` included, keep their bits.
 */
export function f64leBytes(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 8);
  const view = new DataView(out.buffer);
  for (let i = 0; i < values.length; i++) setCanonicalFloat64(view, i * 8, values[i] ?? 0);
  return out;
}
