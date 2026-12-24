/**
 * Pooled arenas for variable-length data referenced by `(offset, length)` (ARCHITECTURE.md §8,
 * PHASE_0_PLAN.md §4.2): agendas, paths, passenger lists.
 *
 * Layout: one typed array of elements, a parallel `len` array (`len[o]` is the length of the live
 * block starting at `o`, else 0), and a free list of `(offset, length)` ranges kept sorted by offset
 * and fully coalesced. `top` is the end of the used range.
 *
 * Invariants (checked by `checkInvariants`):
 * - A1 live blocks and free ranges are disjoint and together cover exactly `[0, top)`.
 * - A2 free ranges are sorted, never adjacent to each other (coalesced) and never end at `top`
 *   (a trailing free range lowers `top` instead).
 * - A3 every element of a free range is zero (released blocks are cleared).
 * - A4 nothing at or above `top` is read, hashed or serialized.
 *
 * Allocation is first-fit by offset, so placement is a pure function of the sequence of
 * `push`/`release` calls. The free list is derivable from `len` and `top` (A1, A2), so only
 * `top`, `len[0..top)` and `data[0..top)` are hashed. Zero-length blocks are allowed: they occupy
 * nothing and `(offset, 0)` is always a valid empty block.
 *
 * `push` validates `data.length` (a non-negative safe integer, read once) and checks the limit
 * before changing anything; if reading an input element throws, the written range is cleared and
 * the allocator is left exactly as it was.
 *
 * Errors: `release`/`read` of anything other than a live block (double release, partial range,
 * never allocated) throws `KernelError('state')`; out-of-range numbers throw `KernelError('range')`;
 * growing past `maxLength` throws `KernelError('overflow')`. Growth replaces the data array, so the
 * owner must re-read `data` after a `push`.
 *
 * Read-only context (ADR-032): while a read port or query runs, `push`, `release`, `set` and `data`
 * throw `ReadOnlyViolation`. An array obtained earlier from `data` is not guarded: never keep one
 * across calls.
 */
import { KernelError, requireRange } from '../errors.js';
import {
  allocColumn,
  columnBytes,
  growColumn,
  NAME_PATTERN,
  type MutableColumn,
  type ReadonlyColumnSlice,
} from './column.js';
import { canonicalF64Bytes, canonicalizeNaNs } from '../hash/nan.js';
import type { ReadOnlyScope } from './ownership.js';
import { copyBytes, type RawF64Segment, type StoreSegments } from './segments.js';

export type ArenaType = 'u32' | 'i32' | 'f64';

export interface ArenaBlock {
  readonly offset: number;
  readonly length: number;
}

export interface ArenaOptions {
  /** Elements preallocated. Integer in 0..maxLength; at least 64 are allocated. Default 256. */
  readonly initialCapacity?: number;
  /** Largest `top` the arena may reach. Integer in 1..MAX_ARENA_LENGTH. Default MAX_ARENA_LENGTH. */
  readonly maxLength?: number;
}

/** 2^28 elements (2 GiB of f64): far above any planned use; keeps every offset a u32. */
export const MAX_ARENA_LENGTH = 0x1000_0000;
const MIN_CAPACITY = 64;

export interface ReadonlyArena<T extends ArenaType = ArenaType, D extends string = string> {
  readonly name: string;
  readonly owner: D;
  readonly type: T;
  /** End of the used range. */
  readonly top: number;
  /** The live block `(offset, length)`; throws if it is not one. Allocates a small view object. */
  read(offset: number, length: number): ReadonlyColumnSlice;
  /** Element `i` of the live block at `offset` (no allocation); throws unless `0 <= i < len`. */
  get(offset: number, i: number): number;
}

/** The owner's capability. Never hand it to another domain: pass `view()`. */
export interface Arena<T extends ArenaType = ArenaType, D extends string = string> extends ReadonlyArena<T, D> {
  /** Copies `data` into a new block and returns where it is. */
  push(data: ArrayLike<number>): ArenaBlock;
  /** Releases a live block. */
  release(offset: number, length: number): void;
  /** Writes element `i` of the live block at `offset`. */
  set(offset: number, i: number, value: number): void;
  /** The raw element array (owner hot paths). Replaced when the arena grows. */
  readonly data: MutableColumn<T>;
  /** Elements allocated (grows by doubling up to `maxLength`). */
  readonly capacity: number;
  /** Number of live non-empty blocks. */
  readonly blocks: number;
  view(): ReadonlyArena<T, D>;
  /** Verifies A1–A3; returns violations (empty when consistent). O(top). */
  checkInvariants(): string[];
}

export class PooledArena<T extends ArenaType, D extends string> implements Arena<T, D>, StoreSegments {
  readonly name: string;
  readonly owner: D;
  readonly type: T;
  readonly maxLength: number;
  readonly segmentNames: readonly string[] = ['data', '$meta', '$len'];

  #data: MutableColumn<T>;
  #len: Uint32Array;
  #top = 0;
  #live = 0;
  readonly #freeOff: number[] = [];
  readonly #freeLen: number[] = [];
  readonly #meta = new Uint32Array(2);
  readonly #view: ReadonlyArena<T, D>;
  readonly #readOnly: ReadOnlyScope;

  constructor(owner: D, name: string, type: T, opts: ArenaOptions = {}, readOnly: ReadOnlyScope) {
    this.#readOnly = readOnly;
    requireRange(NAME_PATTERN.test(name), `invalid arena name: '${name}'`);
    requireRange(type === 'u32' || type === 'i32' || type === 'f64', `invalid arena type: ${String(type)}`);
    const maxLength = opts.maxLength ?? MAX_ARENA_LENGTH;
    requireRange(
      Number.isSafeInteger(maxLength) && maxLength >= 1 && maxLength <= MAX_ARENA_LENGTH,
      `maxLength must be in 1..${MAX_ARENA_LENGTH}: ${maxLength}`,
    );
    const initial = opts.initialCapacity ?? Math.min(256, maxLength);
    requireRange(
      Number.isSafeInteger(initial) && initial >= 0 && initial <= maxLength,
      `initialCapacity must be an integer in 0..${maxLength}: ${initial}`,
    );
    const cap = Math.min(maxLength, Math.max(MIN_CAPACITY, initial));
    this.name = name;
    this.owner = owner;
    this.type = type;
    this.maxLength = maxLength;
    this.#data = allocColumn(type, cap);
    this.#len = new Uint32Array(cap);
    this.#view = makeArenaView(this);
  }

  get top(): number {
    return this.#top;
  }
  get capacity(): number {
    return this.#len.length;
  }
  /** Number of live non-empty blocks. */
  get blocks(): number {
    return this.#live;
  }
  get data(): MutableColumn<T> {
    this.#readOnly.check('data', this.name);
    return this.#data;
  }
  view(): ReadonlyArena<T, D> {
    return this.#view;
  }

  push(data: ArrayLike<number>): ArenaBlock {
    this.#readOnly.check('push', this.name);
    // Read `length` once and validate it before touching any state (review on PR #5).
    const n: unknown = data.length;
    requireRange(typeof n === 'number' && Number.isSafeInteger(n) && n >= 0, `arena push length must be a non-negative safe integer: ${String(n)}`);
    if (n === 0) return { offset: 0, length: 0 };
    // 1. Choose the place (first fit by offset, else the end) without changing allocator state.
    let k = 0;
    while (k < this.#freeOff.length && (this.#freeLen[k] ?? 0) < n) k++;
    const fromFree = k < this.#freeOff.length;
    const offset = fromFree ? (this.#freeOff[k] ?? 0) : this.#top;
    if (!fromFree) {
      if (n > this.maxLength - this.#top) {
        throw new KernelError('overflow', `arena '${this.name}' is full (${this.maxLength} elements)`);
      }
      this.#ensure(this.#top + n); // capacity only: not part of the logical state
    }
    // 2. Copy. Reading the input may throw (getters, proxies, non-numeric values): if it does, clear
    //    what was written (the range was all zero, A3/A4) and rethrow with the allocator unchanged.
    const d = this.#data;
    let i = 0;
    try {
      for (; i < n; i++) d[offset + i] = data[i] ?? 0;
    } catch (e) {
      d.fill(0, offset, offset + i);
      throw e;
    }
    // 3. Commit.
    if (fromFree) {
      const len = this.#freeLen[k] ?? 0;
      if (len === n) {
        this.#freeOff.splice(k, 1);
        this.#freeLen.splice(k, 1);
      } else {
        this.#freeOff[k] = offset + n;
        this.#freeLen[k] = len - n;
      }
    } else {
      this.#top += n;
    }
    this.#len[offset] = n;
    this.#live += 1;
    return { offset, length: n };
  }

  release(offset: number, length: number): void {
    this.#readOnly.check('release', this.name);
    this.#requireBlock(offset, length);
    if (length === 0) return;
    this.#data.fill(0, offset, offset + length);
    this.#len[offset] = 0;
    this.#live -= 1;
    // Insert at the sorted position, then coalesce with neighbours.
    let k = 0;
    while (k < this.#freeOff.length && (this.#freeOff[k] ?? 0) < offset) k++;
    this.#freeOff.splice(k, 0, offset);
    this.#freeLen.splice(k, 0, length);
    const next = k + 1;
    if (next < this.#freeOff.length && offset + length === this.#freeOff[next]) {
      this.#freeLen[k] = length + (this.#freeLen[next] ?? 0);
      this.#freeOff.splice(next, 1);
      this.#freeLen.splice(next, 1);
    }
    if (k > 0 && (this.#freeOff[k - 1] ?? 0) + (this.#freeLen[k - 1] ?? 0) === offset) {
      this.#freeLen[k - 1] = (this.#freeLen[k - 1] ?? 0) + (this.#freeLen[k] ?? 0);
      this.#freeOff.splice(k, 1);
      this.#freeLen.splice(k, 1);
    }
    const last = this.#freeOff.length - 1;
    if (last >= 0 && (this.#freeOff[last] ?? 0) + (this.#freeLen[last] ?? 0) === this.#top) {
      this.#top = this.#freeOff[last] ?? 0;
      this.#freeOff.pop();
      this.#freeLen.pop();
    }
  }

  read(offset: number, length: number): ReadonlyColumnSlice {
    this.#requireBlock(offset, length);
    return new ArenaSlice(this, offset, length);
  }

  get(offset: number, i: number): number {
    this.#requireElement(offset, i);
    return this.#data[offset + i] ?? 0;
  }

  set(offset: number, i: number, value: number): void {
    this.#readOnly.check('set', this.name);
    this.#requireElement(offset, i);
    this.#data[offset + i] = value;
  }

  forEachSegment(fn: (segment: number, bytes: Uint8Array) => void, f64?: RawF64Segment): void {
    this.#meta[0] = this.#top;
    this.#meta[1] = this.#live;
    // f64 data goes out with every NaN canonical, without changing the arena (hash/nan.ts), or
    // raw to `f64` when given (see `StoreSegments.forEachSegment`).
    const d = this.#data;
    if (!(d instanceof Float64Array)) fn(0, columnBytes(d, this.#top));
    else if (f64 !== undefined) f64(0, d, this.#top);
    else fn(0, canonicalF64Bytes(d, this.#top));
    fn(1, columnBytes(this.#meta, 2));
    fn(2, columnBytes(this.#len, this.#top));
  }

  /**
   * Validates a snapshot of this arena's segments (`data`, `$meta`, `$len`, as `forEachSegment`
   * produces them) and returns a function that installs it; nothing changes before that call. The
   * free list is rebuilt from `$len` (it is derivable, A1/A2), so first-fit placement after a
   * restore is identical. Throws `KernelError('range')` unless the segments describe a state this
   * arena could have reached: `top <= maxLength`, blocks inside `[0, top)` with zero interior
   * lengths, free elements zero, no free range ending at `top`, and `blocks` matching.
   */
  prepareRestore(segments: readonly Uint8Array[]): () => void {
    requireRange(segments.length === 3, `arena '${this.name}': expected 3 segments, got ${segments.length}`);
    const meta = new Uint32Array(2);
    copyBytes(meta, segments[1] as Uint8Array, 2, `${this.name}.$meta`);
    const top = meta[0] ?? 0;
    const blocks = meta[1] ?? 0;
    requireRange(top <= this.maxLength, `arena '${this.name}': top ${top} exceeds maxLength ${this.maxLength}`);
    let cap = Math.max(MIN_CAPACITY, top);
    cap = Math.min(cap, this.maxLength);
    const data = allocColumn(this.type, cap);
    const len = new Uint32Array(cap);
    const dataBytes = segments[0] as Uint8Array;
    copyBytes(data, dataBytes, top, `${this.name}.data`);
    copyBytes(len, segments[2] as Uint8Array, top, `${this.name}.$len`);
    const w = data.BYTES_PER_ELEMENT;
    const freeOff: number[] = [];
    const freeLen: number[] = [];
    let live = 0;
    let pos = 0;
    while (pos < top) {
      const n = len[pos] ?? 0;
      if (n > 0) {
        requireRange(n <= top - pos, `arena '${this.name}': block at ${pos} overruns top`);
        for (let k = pos + 1; k < pos + n; k++) requireRange(len[k] === 0, `arena '${this.name}': length inside block at ${k}`);
        live += 1;
        pos += n;
        continue;
      }
      const start = pos;
      while (pos < top && len[pos] === 0) {
        for (let b = pos * w; b < (pos + 1) * w; b++) requireRange(dataBytes[b] === 0, `arena '${this.name}': free element ${pos} is not zero`);
        pos += 1;
      }
      requireRange(pos < top, `arena '${this.name}': a free range ends at top`);
      freeOff.push(start);
      freeLen.push(pos - start);
    }
    requireRange(live === blocks, `arena '${this.name}': ${live} blocks but blocks=${blocks}`);
    // Restored f64 data holds only the canonical NaN, whatever bits the snapshot carried.
    if (data instanceof Float64Array) canonicalizeNaNs(data, top);
    return () => {
      this.#data = data;
      this.#len = len;
      this.#top = top;
      this.#live = live;
      this.#freeOff.length = 0;
      this.#freeLen.length = 0;
      for (let k = 0; k < freeOff.length; k++) {
        this.#freeOff.push(freeOff[k] ?? 0);
        this.#freeLen.push(freeLen[k] ?? 0);
      }
    };
  }

  /** Verifies A1–A3. Returns the list of violations (empty when consistent). O(top). */
  checkInvariants(): string[] {
    const out: string[] = [];
    let pos = 0;
    let k = 0;
    let live = 0;
    while (pos < this.#top) {
      const len = this.#len[pos] ?? 0;
      if (len > 0) {
        live += 1;
        pos += len;
        continue;
      }
      if (this.#freeOff[k] !== pos) {
        out.push(`A1: position ${pos} is neither a live block nor the next free range`);
        break;
      }
      const flen = this.#freeLen[k] ?? 0;
      for (let i = pos; i < pos + flen; i++) {
        if (this.#data[i] !== 0 || (i > pos && this.#len[i] !== 0)) out.push(`A3: free element ${i} not cleared`);
      }
      if (k > 0 && (this.#freeOff[k - 1] ?? 0) + (this.#freeLen[k - 1] ?? 0) === pos) out.push(`A2: adjacent free ranges at ${pos}`);
      pos += flen;
      k += 1;
    }
    if (pos !== this.#top) out.push(`A1: blocks overrun top (${pos} > ${this.#top})`);
    if (k !== this.#freeOff.length) out.push(`A1: ${this.#freeOff.length - k} free ranges outside [0, top)`);
    if (k > 0 && pos === this.#top && (this.#freeOff[k - 1] ?? 0) + (this.#freeLen[k - 1] ?? 0) === this.#top) {
      out.push('A2: a free range ends at top');
    }
    if (live !== this.#live) out.push(`A1: ${live} live blocks but blocks=${this.#live}`);
    return out;
  }

  #requireBlock(offset: number, length: number): void {
    requireRange(
      Number.isSafeInteger(offset) && Number.isSafeInteger(length) && offset >= 0 && length >= 0,
      `invalid arena block (${offset}, ${length})`,
    );
    if (length === 0) return;
    if (offset >= this.#top || this.#len[offset] !== length) {
      throw new KernelError('state', `(${offset}, ${length}) is not a live block of arena '${this.name}'`);
    }
  }

  #requireElement(offset: number, i: number): void {
    const len = offset >= 0 && offset < this.#top ? (this.#len[offset] ?? 0) : 0;
    if (!(Number.isInteger(i) && i >= 0 && i < len)) {
      throw new KernelError('range', `element ${i} of block at ${offset} is outside a live block of '${this.name}'`);
    }
  }

  #ensure(end: number): void {
    if (end <= this.capacity) return;
    let cap = this.capacity;
    while (cap < end) cap *= 2;
    cap = Math.min(cap, this.maxLength);
    this.#data = growColumn(this.#data, cap);
    this.#len = growColumn(this.#len, cap);
  }
}

class ArenaSlice implements ReadonlyColumnSlice {
  readonly #a: PooledArena<ArenaType, string>;
  readonly #offset: number;
  readonly length: number;
  constructor(a: PooledArena<ArenaType, string>, offset: number, length: number) {
    this.#a = a;
    this.#offset = offset;
    this.length = length;
  }
  get(i: number): number {
    return this.#a.get(this.#offset, i);
  }
}

function makeArenaView<T extends ArenaType, D extends string>(a: PooledArena<T, D>): ReadonlyArena<T, D> {
  const view: ReadonlyArena<T, D> = {
    name: a.name,
    owner: a.owner,
    type: a.type,
    get top() {
      return a.top;
    },
    read: (offset, length) => a.read(offset, length),
    get: (offset, i) => a.get(offset, i),
  };
  return Object.freeze(view);
}
