/**
 * Sequential random streams for world generation (SIMULATION_DESIGN.md §7.1, ADR-008).
 *
 * Generator: sfc32 (Doty-Humphrey's Small Fast Counting generator, 128-bit state, 32-bit output).
 * `fork(label)` derives a child from the parent's *construction key* and the label, never from the
 * parent's current state, so a stage that changes how many numbers it draws never shifts any other
 * stage.
 */
import { requireRange } from '../errors.js';
import { mix32 } from './keyed.js';

const INV_2_32 = 1 / 4294967296;

/** Deterministic 32-bit hash of a string (FNV-1a over UTF-16 code units, then avalanche). */
export function hashString(s: string, seed = 0): number {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return mix32(h);
}

export interface Rng {
  /** Uniform in [0, 1), 32-bit resolution. */
  next(): number;
  /** Next raw u32. */
  nextU32(): number;
  /** Uniform integer in [lo, hi) (unbiased). */
  int(lo: number, hi: number): number;
  /** Independent child stream derived from this stream's key and `label`. */
  fork(label: string): Rng;
  /** [a, b, c, counter, key] for snapshots. */
  state(): Uint32Array;
}

class Sfc32 implements Rng {
  #a: number;
  #b: number;
  #c: number;
  #d: number;
  readonly #key: number;

  constructor(key: number, a: number, b: number, c: number, d: number) {
    this.#key = key >>> 0;
    this.#a = a >>> 0;
    this.#b = b >>> 0;
    this.#c = c >>> 0;
    this.#d = d >>> 0;
  }

  nextU32(): number {
    const t = (((this.#a + this.#b) >>> 0) + this.#d) >>> 0;
    this.#d = (this.#d + 1) >>> 0;
    this.#a = (this.#b ^ (this.#b >>> 9)) >>> 0;
    this.#b = (this.#c + (this.#c << 3)) >>> 0;
    this.#c = ((this.#c << 21) | (this.#c >>> 11)) >>> 0;
    this.#c = (this.#c + t) >>> 0;
    return t;
  }

  next(): number {
    return this.nextU32() * INV_2_32;
  }

  int(lo: number, hi: number): number {
    requireRange(Number.isSafeInteger(lo) && Number.isSafeInteger(hi) && hi > lo && hi - lo <= 0x1_0000_0000, `int(${lo}, ${hi}): need integers with 0 < hi - lo <= 2^32`);
    const range = hi - lo;
    // Rejection sampling: accept only below the largest multiple of `range` in [0, 2^32).
    const limit = 0x1_0000_0000 - (0x1_0000_0000 % range);
    for (;;) {
      const u = this.nextU32();
      if (u < limit) return lo + (u % range);
    }
  }

  fork(label: string): Rng {
    return seeded(hashString(label, this.#key));
  }

  state(): Uint32Array {
    return Uint32Array.of(this.#a, this.#b, this.#c, this.#d, this.#key);
  }
}

function seeded(key: number): Rng {
  const rng = new Sfc32(key, mix32(key ^ 0x6a09e667), mix32(key ^ 0xbb67ae85), mix32(key ^ 0x3c6ef372), 1);
  for (let i = 0; i < 12; i++) rng.nextU32(); // warm-up, as recommended for sfc32
  return rng;
}

/** Root stream for `(seed, label)`. */
export function createRng(seed: number, label: string): Rng {
  requireRange(Number.isInteger(seed) && seed >= 0 && seed <= 0xffff_ffff, `seed must be a u32, got ${seed}`);
  return seeded(hashString(label, seed));
}

/** Restores a stream from `state()`. */
export function restoreRng(state: Uint32Array): Rng {
  requireRange(state.length === 5, `RNG state must have 5 words, got ${state.length}`);
  const [a, b, c, d, key] = state as unknown as [number, number, number, number, number];
  return new Sfc32(key, a, b, c, d);
}
