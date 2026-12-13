/**
 * Generational handles (ARCHITECTURE.md §8): a 24-bit slot index and an 8-bit generation in one
 * unsigned 32-bit integer. Freeing a slot bumps its generation, so stale handles are detectable.
 */
import { requireRange } from './errors.js';

export type Handle<T extends string> = number & { readonly __entity: T };

export const INDEX_BITS = 24;
export const GEN_BITS = 8;
/** Largest usable slot index. Index 0xFFFFFF is reserved so `NULL_HANDLE` never names a slot. */
export const MAX_INDEX = 0xff_fffe;
export const MAX_GEN = 0xff;
const INDEX_MASK = 0xff_ffff;

/** A handle that never refers to a live entity (all bits set). */
export const NULL_HANDLE = 0xffff_ffff as Handle<never>;

export function makeHandle<T extends string>(index: number, gen: number): Handle<T> {
  requireRange(Number.isInteger(index) && index >= 0 && index <= MAX_INDEX, `handle index out of range: ${index}`);
  requireRange(Number.isInteger(gen) && gen >= 0 && gen <= MAX_GEN, `handle generation out of range: ${gen}`);
  return (((gen << INDEX_BITS) | index) >>> 0) as Handle<T>;
}

export function handleIndex(h: Handle<string>): number {
  return h & INDEX_MASK;
}

export function handleGen(h: Handle<string>): number {
  return h >>> INDEX_BITS;
}

/** The generation after `gen`, wrapping from 255 to 0. */
export function nextGeneration(gen: number): number {
  return (gen + 1) & MAX_GEN;
}

export function isNullHandle(h: number): boolean {
  return h === NULL_HANDLE;
}
