/**
 * Keyed, counter-based randomness for runtime decisions (SIMULATION_DESIGN.md §7.1, ADR-008).
 *
 * `rand(seed, stream, entity, counter)` is a pure function: the same key always yields the same
 * number. A citizen's draws therefore depend only on (seed, purpose, citizen, how many draws it has
 * made for that purpose); adding citizens, reordering loops or answering queries in parallel cannot
 * change anyone else's draws.
 *
 * Construction: the four 32-bit key words are absorbed one at a time into a lowbias32 avalanche
 * permutation (Wellons, "hash-prospector"), each word offset by its own odd constant, followed by
 * one finalising round. Only 32-bit integer operations are used (Math.imul, shifts, xor), which are
 * exact on every engine.
 */
import { KernelError, requireRange } from '../errors.js';

export type StreamId = number & { readonly __brand: 'StreamId' };

/** Brands a u32 as a stream id. Stream ids are allocated from a registry in `contracts` (PR F). */
export function streamId(n: number): StreamId {
  requireRange(Number.isInteger(n) && n >= 0 && n <= 0xffff_ffff, `stream id must be a u32, got ${n}`);
  return n as StreamId;
}

/** lowbias32: a bijective 32-bit avalanche permutation. */
export function mix32(x: number): number {
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

const K_SEED = 0x9e3779b9;
const K_STREAM = 0x85ebca6b;
const K_ENTITY = 0xc2b2ae35;
const K_COUNTER = 0x27d4eb2f;
const K_FINAL = 0x165667b1;
const K_SECOND = 0xd3a2646c;
const INV_2_32 = 1 / 4294967296; // 2^-32
const INV_2_53 = 1 / 9007199254740992; // 2^-53

/** The 32-bit keyed hash behind `rand`. */
export function hash4(seed: number, stream: number, entity: number, counter: number): number {
  let h = mix32((seed ^ K_SEED) >>> 0);
  h = mix32((h ^ (stream + K_STREAM)) >>> 0);
  h = mix32((h ^ (entity + K_ENTITY)) >>> 0);
  h = mix32((h ^ (counter + K_COUNTER)) >>> 0);
  return mix32((h ^ K_FINAL) >>> 0);
}

/** Uniform in [0, 1) with 32-bit resolution. Pure function of the key. */
export function rand(seed: number, stream: StreamId, entity: number, counter: number): number {
  return hash4(seed, stream, entity, counter) * INV_2_32;
}

/** Uniform in [0, 1) with 53-bit resolution, for values where resolution matters. */
export function rand53(seed: number, stream: StreamId, entity: number, counter: number): number {
  const h1 = hash4(seed, stream, entity, counter);
  const h2 = mix32((h1 ^ K_SECOND) >>> 0);
  return ((h1 >>> 5) * 67108864 + (h2 >>> 6)) * INV_2_53; // 27 + 26 bits
}

/** Counter for daily decisions: `day × 64 + slot` (SIMULATION_DESIGN.md §7.1). */
export function dailyCounter(day: number, slot: number): number {
  requireRange(Number.isInteger(slot) && slot >= 0 && slot < 64, `slot must be in [0, 64), got ${slot}`);
  requireRange(Number.isInteger(day) && day >= 0 && day * 64 + slot <= 0xffff_ffff, `day out of range: ${day}`);
  return day * 64 + slot;
}

/** A per-entity counter column (u32). PR C's `MutableColumn<'u32'>` is a `Uint32Array`. */
export type CounterColumn = Uint32Array;

/** Convenience wrapper bound to (stream, entity); `next()` uses and increments the entity's counter. */
export interface KeyedRng {
  next(): number;
  at(counter: number): number;
}

export function keyed(seed: number, stream: StreamId, entity: number, counters: CounterColumn): KeyedRng {
  requireRange(Number.isInteger(entity) && entity >= 0 && entity < counters.length, `entity ${entity} outside counter column`);
  return {
    next(): number {
      const c = counters[entity] ?? 0;
      if (c === 0xffff_ffff) throw new KernelError('overflow', `keyed RNG counter exhausted for entity ${entity}`);
      counters[entity] = c + 1;
      return rand(seed, stream, entity, c);
    },
    at(counter: number): number {
      return rand(seed, stream, entity, counter);
    },
  };
}
