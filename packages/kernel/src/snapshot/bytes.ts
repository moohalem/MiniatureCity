/**
 * Explicit little-endian byte encoding for snapshot payloads (SIMULATION §8.1: "little-endian"),
 * and strict UTF-8. Nothing here depends on the platform's byte order or on host APIs
 * (`TextEncoder` is not part of the kernel's ES2023 environment, so UTF-8 is implemented here).
 *
 * `ByteReader` treats its input as untrusted (ARCHITECTURE §11): every read is bounds-checked and a
 * short or malformed input throws `SnapshotFault`, which the snapshot API turns into a
 * `SnapshotError` result. No read allocates more than the bytes actually present.
 */
import { setCanonicalFloat64 } from '../hash/nan.js';
import { SnapshotFault } from './format.js';

export class ByteWriter {
  #buf = new Uint8Array(256);
  #view = new DataView(this.#buf.buffer);
  #n = 0;

  get length(): number {
    return this.#n;
  }

  u8(v: number): void {
    this.#room(1);
    this.#view.setUint8(this.#n, v);
    this.#n += 1;
  }
  u16(v: number): void {
    this.#room(2);
    this.#view.setUint16(this.#n, v, true);
    this.#n += 2;
  }
  u32(v: number): void {
    this.#room(4);
    this.#view.setUint32(this.#n, v, true);
    this.#n += 4;
  }
  /**
   * IEEE-754 binary64, little-endian: exact for every non-NaN value (safe integers, ±Infinity,
   * -0, subnormals); every NaN is written as the canonical `0x7ff8000000000000` (hash/nan.ts).
   */
  f64(v: number): void {
    this.#room(8);
    setCanonicalFloat64(this.#view, this.#n, v);
    this.#n += 8;
  }
  bytes(b: Uint8Array): void {
    this.#room(b.length);
    this.#buf.set(b, this.#n);
    this.#n += b.length;
  }
  /** u32 byte length, then the UTF-8 bytes. */
  string(s: string): void {
    const b = utf8Encode(s);
    this.u32(b.length);
    this.bytes(b);
  }
  /** Each element's little-endian bytes, element by element (explicit; no platform byte order). */
  u16s(a: ArrayLike<number>): void {
    for (let i = 0; i < a.length; i++) this.u16(a[i] ?? 0);
  }
  u32s(a: ArrayLike<number>): void {
    for (let i = 0; i < a.length; i++) this.u32(a[i] ?? 0);
  }
  f64s(a: ArrayLike<number>): void {
    for (let i = 0; i < a.length; i++) this.f64(a[i] ?? 0);
  }
  /** A copy of the bytes written. */
  finish(): Uint8Array {
    return this.#buf.slice(0, this.#n);
  }

  #room(n: number): void {
    if (this.#n + n <= this.#buf.length) return;
    let cap = this.#buf.length * 2;
    while (cap < this.#n + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.#buf.subarray(0, this.#n));
    this.#buf = next;
    this.#view = new DataView(next.buffer);
  }
}

export class ByteReader {
  readonly #b: Uint8Array;
  readonly #view: DataView;
  readonly #what: string;
  #pos = 0;

  constructor(bytes: Uint8Array, what: string) {
    this.#b = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.#what = what;
  }

  get position(): number {
    return this.#pos;
  }
  get remaining(): number {
    return this.#b.length - this.#pos;
  }

  u8(): number {
    this.#need(1);
    const v = this.#view.getUint8(this.#pos);
    this.#pos += 1;
    return v;
  }
  u16(): number {
    this.#need(2);
    const v = this.#view.getUint16(this.#pos, true);
    this.#pos += 2;
    return v;
  }
  u32(): number {
    this.#need(4);
    const v = this.#view.getUint32(this.#pos, true);
    this.#pos += 4;
    return v;
  }
  f64(): number {
    this.#need(8);
    const v = this.#view.getFloat64(this.#pos, true);
    this.#pos += 8;
    return v;
  }
  /** A view of the next `n` bytes (no copy). */
  bytes(n: number): Uint8Array {
    this.#need(n);
    const out = this.#b.subarray(this.#pos, this.#pos + n);
    this.#pos += n;
    return out;
  }
  string(): string {
    return utf8Decode(this.bytes(this.u32()), this.#what);
  }
  /**
   * A count that is followed by at least `count × bytesEach` bytes. Checked before anything sized
   * from it is allocated, so a forged count cannot cause a large allocation.
   */
  count(bytesEach: number): number {
    const n = this.u32();
    if (n * bytesEach > this.remaining) this.fail(`count ${n} exceeds the remaining ${this.remaining} bytes`);
    return n;
  }
  u16s(n: number): Uint16Array {
    this.#need(n * 2);
    const out = new Uint16Array(n);
    for (let i = 0; i < n; i++) out[i] = this.u16();
    return out;
  }
  u32s(n: number): Uint32Array {
    this.#need(n * 4);
    const out = new Uint32Array(n);
    for (let i = 0; i < n; i++) out[i] = this.u32();
    return out;
  }
  f64s(n: number): Float64Array {
    this.#need(n * 8);
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) out[i] = this.f64();
    return out;
  }
  u8s(n: number): Uint8Array {
    return this.bytes(n).slice();
  }
  /** Throws unless every byte was consumed. */
  end(): void {
    if (this.#pos !== this.#b.length) this.fail(`${this.#b.length - this.#pos} unexpected trailing bytes`);
  }
  fail(message: string): never {
    throw new SnapshotFault('malformed', `${this.#what}: ${message}`);
  }

  #need(n: number): void {
    if (!(Number.isSafeInteger(n) && n >= 0 && n <= this.#b.length - this.#pos)) {
      throw new SnapshotFault('truncated', `${this.#what}: needs ${n} bytes at ${this.#pos}, ${this.#b.length - this.#pos} left`);
    }
  }
}

/** UTF-8 bytes of `s`. Lone surrogates are not encodable and throw `SnapshotFault('malformed')`. */
export function utf8Encode(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      const d = s.charCodeAt(i + 1);
      if (c > 0xdbff || !(d >= 0xdc00 && d <= 0xdfff)) throw new SnapshotFault('malformed', `lone surrogate at ${i}`);
      c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
      i += 1;
    }
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/**
 * Strict UTF-8 decoding: rejects truncated sequences, overlong forms, surrogates and code points
 * above U+10FFFF (`SnapshotFault('malformed')`), so every string has exactly one byte form.
 */
export function utf8Decode(b: Uint8Array, what = 'text'): string {
  let s = '';
  const fail = (i: number): never => {
    throw new SnapshotFault('malformed', `${what}: invalid UTF-8 at byte ${i}`);
  };
  const cont = (i: number): number => {
    const x = b[i];
    if (x === undefined || (x & 0xc0) !== 0x80) fail(i);
    return (x as number) & 63;
  };
  for (let i = 0; i < b.length; ) {
    const x = b[i] ?? 0;
    let c: number;
    if (x < 0x80) {
      c = x;
      i += 1;
    } else if (x >= 0xc2 && x <= 0xdf) {
      c = ((x & 31) << 6) | cont(i + 1);
      i += 2;
    } else if (x >= 0xe0 && x <= 0xef) {
      c = ((x & 15) << 12) | (cont(i + 1) << 6) | cont(i + 2);
      if (c < 0x800 || (c >= 0xd800 && c <= 0xdfff)) fail(i);
      i += 3;
    } else if (x >= 0xf0 && x <= 0xf4) {
      c = ((x & 7) << 18) | (cont(i + 1) << 12) | (cont(i + 2) << 6) | cont(i + 3);
      if (c < 0x10000 || c > 0x10ffff) fail(i);
      i += 4;
    } else {
      return fail(i);
    }
    s += String.fromCodePoint(c);
  }
  return s;
}
