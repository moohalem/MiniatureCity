/**
 * IEEE-754 word access for dmath (the C macros GET_HIGH_WORD, INSERT_WORDS, ...). Uses typed-array
 * views on one buffer; the platform must be little-endian, which is asserted at load.
 */
import { KernelError } from '../errors.js';

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
const i32 = new Int32Array(f64.buffer);

f64[0] = 1;
if (u32[1] !== 0x3ff0_0000) throw new KernelError('state', 'kernel/dmath requires a little-endian platform');

/** High 32 bits as a signed integer (sign, exponent, top of mantissa). */
export function hi(x: number): number {
  f64[0] = x;
  return i32[1] ?? 0;
}
/** Low 32 bits as an unsigned integer. */
export function lo(x: number): number {
  f64[0] = x;
  return u32[0] ?? 0;
}
export function fromWords(high: number, low: number): number {
  u32[1] = high >>> 0;
  u32[0] = low >>> 0;
  return f64[0] ?? 0;
}
export function withLow(x: number, low: number): number {
  f64[0] = x;
  u32[0] = low >>> 0;
  return f64[0] ?? 0;
}
export function withHigh(x: number, high: number): number {
  f64[0] = x;
  u32[1] = high >>> 0;
  return f64[0] ?? 0;
}

const two54 = 1.8014398509481984e16; // 2^54
const twom54 = 5.551115123125783e-17; // 2^-54
const huge = 1.0e300;
const tiny = 1.0e-300;

function copysign(x: number, s: number): number {
  return withHigh(x, (hi(x) & 0x7fffffff) | (hi(s) & 0x80000000));
}

/** x · 2^n, exact unless the result overflows or underflows (s_scalbn.c). */
export function scalbn(x: number, n: number): number {
  let hx = hi(x);
  const lx = lo(x);
  let k = (hx & 0x7ff00000) >> 20;
  if (k === 0) {
    if ((lx | (hx & 0x7fffffff)) === 0) return x; // ±0
    x *= two54;
    hx = hi(x);
    k = ((hx & 0x7ff00000) >> 20) - 54;
    if (n < -50000) return tiny * x;
  }
  if (k === 0x7ff) return x + x; // NaN or Inf
  k = k + n;
  if (k > 0x7fe) return huge * copysign(huge, x);
  if (k > 0) return withHigh(x, (hx & 0x800fffff) | (k << 20));
  if (k <= -54) {
    if (n > 50000) return huge * copysign(huge, x);
    return tiny * copysign(tiny, x);
  }
  k += 54;
  return withHigh(x, (hx & 0x800fffff) | (k << 20)) * twom54;
}
