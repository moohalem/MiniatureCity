/**
 * SoA tables with generational handles (ARCHITECTURE.md §8, ADR-010, PHASE_0_PLAN.md §4.2).
 *
 * Layout: one typed array per schema column, indexed by slot index, plus three structural columns:
 * a generation per slot, a live flag per slot, and a LIFO free list of slot indices.
 *
 * Invariants (checked by `checkInvariants`, exercised by property tests):
 * - I1 `0 <= count <= highWater <= capacity <= maxRows`.
 * - I2 slot `i` is live iff `i < highWater` and `live[i] === 1`; exactly `count` slots are live.
 * - I3 the free list holds exactly the non-live slots below `highWater`, each once.
 * - I4 every data column of a non-live slot is zero (freed rows are cleared), so a slot always
 *   starts zeroed when allocated and freed rows cannot leak into hashes.
 * - I5 nothing at or above `highWater` is ever read, hashed or serialized: capacity slack is invisible.
 *
 * Lifecycle of a slot: never used (>= highWater) → live (alloc) → free (free bumps the generation,
 * clears the row, pushes the index) → live again (alloc pops the most recently freed index, LIFO).
 * Generations are 8-bit and wrap from 255 to 0 (ids.ts), so a handle kept across 256 reuses of its
 * slot can alias a newer entity; holders of long-lived handles must drop them on the owner's
 * removal message (ARCHITECTURE §7.1).
 *
 * Growth: capacity doubles (capped at `maxRows`). Growing replaces every column array, so owner code
 * must re-read `col()` after any `alloc` that may grow; never cache a column across an `alloc`.
 *
 * Handle errors: `free`/`index` throw `KernelError('range')` for `NULL_HANDLE`, the reserved index
 * or an index never allocated, and `KernelError('stale-handle')` for a handle whose slot is free or
 * whose generation differs. `isLive` never throws. `alloc` throws `KernelError('overflow')` at
 * `maxRows` live rows.
 *
 * Read-only context (ADR-032): while a read port or query runs, `alloc`, `free` and `col` throw
 * `ReadOnlyViolation`; the owner reads through `view()` there. An array obtained earlier from `col`
 * is not guarded, so never keep one across calls.
 */
import { DetMap } from '../collections/det-map.js';
import { KernelError, requireRange } from '../errors.js';
import { handleGen, handleIndex, makeHandle, MAX_INDEX, nextGeneration, type Handle } from '../ids.js';
import {
  allocColumn,
  columnBytes,
  growColumn,
  isColumnType,
  NAME_PATTERN,
  type AnyColumn,
  type ColumnType,
  type MutableColumn,
  type ReadonlyColumn,
} from './column.js';
import { canonicalF64Bytes, canonicalizeNaNs } from '../hash/nan.js';
import type { ReadOnlyScope } from './ownership.js';
import { copyBytes, type RawF64Segment, type StoreSegments } from './segments.js';

export interface TableSchema {
  /** Entity kind; also the handle brand (`Handle<name>`) and the store name. */
  readonly name: string;
  /** Schema version, bumped on any column change (SIMULATION §8.2). */
  readonly version: number;
  /** Column name → type. Order of keys is the column order for hashing and snapshots. */
  readonly columns: Readonly<Record<string, ColumnType>>;
}

/**
 * Returns a frozen copy of `schema` (and of its `columns`), keeping literal types:
 * `defineSchema({ name: 'agent', version: 1, columns: { x: 'u32' } })`. Tables also take their own
 * frozen snapshot at construction, so mutating the object passed in never affects a table.
 */
export function defineSchema<const S extends TableSchema>(schema: S): S {
  return snapshotSchema(schema);
}

/** A deep-frozen copy of a schema: columns copied in key order, each property read once. */
export function snapshotSchema<S extends TableSchema>(schema: S): S {
  const src: unknown = schema.columns;
  requireRange(typeof src === 'object' && src !== null, `table '${String(schema.name)}' has no columns object`);
  const columns: Record<string, ColumnType> = {};
  for (const k of Object.keys(src)) columns[k] = (src as Record<string, ColumnType>)[k] as ColumnType;
  return Object.freeze({ name: schema.name, version: schema.version, columns: Object.freeze(columns) }) as unknown as S;
}

export type ColumnName<S extends TableSchema> = keyof S['columns'] & string;

export interface TableOptions {
  /** Slots preallocated. Integer in 0..maxRows; at least 16 are allocated. Default 64. */
  readonly initialCapacity?: number;
  /** Most rows the table may ever hold. Integer in 1..MAX_ROWS. Default MAX_ROWS. */
  readonly maxRows?: number;
}

/** Every usable handle index 0..MAX_INDEX. */
export const MAX_ROWS = MAX_INDEX + 1;
const MIN_CAPACITY = 16;

/** What other domains receive: reads only. */
export interface ReadonlyTable<S extends TableSchema, D extends string = string> {
  readonly owner: D;
  readonly schema: S;
  readonly count: number;
  readonly highWater: number;
  readonly capacity: number;
  isLive(h: Handle<S['name']>): boolean;
  /** Slot index of a live handle; throws like `Table.index`. */
  index(h: Handle<S['name']>): number;
  col(name: ColumnName<S>): ReadonlyColumn;
  /** Calls `fn` for every live slot in ascending slot index. Do not alloc/free during the call. */
  forEachLive(fn: (index: number, h: Handle<S['name']>) => void): void;
}

/**
 * The owner's capability. Never hand it to another domain: pass `view()`. Deliberately not a
 * subtype of `ReadonlyTable`: its `col` returns the raw array, which has no `get`.
 */
export interface Table<S extends TableSchema, D extends string = string> {
  readonly owner: D;
  readonly schema: S;
  readonly count: number;
  readonly highWater: number;
  readonly capacity: number;
  isLive(h: Handle<S['name']>): boolean;
  /** Slot index of a live handle; see the module comment for the errors. */
  index(h: Handle<S['name']>): number;
  forEachLive(fn: (index: number, h: Handle<S['name']>) => void): void;
  alloc(): Handle<S['name']>;
  free(h: Handle<S['name']>): void;
  col<K extends ColumnName<S>>(name: K): MutableColumn<S['columns'][K]>;
  view(): ReadonlyTable<S, D>;
  /** Verifies I1–I4; returns violations (empty when consistent). O(capacity). */
  checkInvariants(): string[];
}

export function validateSchema(schema: TableSchema): readonly string[] {
  requireRange(typeof schema.name === 'string' && NAME_PATTERN.test(schema.name), `invalid table name: '${String(schema.name)}'`);
  requireRange(Number.isSafeInteger(schema.version) && schema.version >= 0, `invalid schema version: ${schema.version}`);
  const names = Object.keys(schema.columns);
  requireRange(names.length > 0, `table '${schema.name}' has no columns`);
  for (const n of names) {
    requireRange(NAME_PATTERN.test(n), `invalid column name: '${schema.name}.${n}'`);
    requireRange(isColumnType(schema.columns[n]), `invalid column type for '${schema.name}.${n}'`);
  }
  return names;
}

export class SoaTable<S extends TableSchema, D extends string> implements Table<S, D>, StoreSegments {
  readonly owner: D;
  readonly schema: S;
  readonly name: string;
  readonly maxRows: number;
  readonly segmentNames: readonly string[];

  readonly #names: readonly string[];
  readonly #colIndex = new DetMap<string, number>();
  #cols: AnyColumn[];
  #gen: Uint8Array;
  #live: Uint8Array;
  #free: Uint32Array;
  #freeTop = 0;
  #count = 0;
  #highWater = 0;
  readonly #meta = new Uint32Array(3);
  readonly #view: ReadonlyTable<S, D>;
  readonly #readOnly: ReadOnlyScope;

  constructor(owner: D, input: S, opts: TableOptions = {}, readOnly: ReadOnlyScope) {
    this.#readOnly = readOnly;
    // Own immutable snapshot: later changes to `input` cannot desync schema, columns or registry
    // metadata (review on PR #5).
    const schema = snapshotSchema(input);
    this.#names = validateSchema(schema);
    const maxRows = opts.maxRows ?? MAX_ROWS;
    requireRange(Number.isSafeInteger(maxRows) && maxRows >= 1 && maxRows <= MAX_ROWS, `maxRows must be in 1..${MAX_ROWS}: ${maxRows}`);
    const initial = opts.initialCapacity ?? Math.min(64, maxRows);
    requireRange(
      Number.isSafeInteger(initial) && initial >= 0 && initial <= maxRows,
      `initialCapacity must be an integer in 0..${maxRows}: ${initial}`,
    );
    const cap = Math.min(maxRows, Math.max(MIN_CAPACITY, initial));
    this.owner = owner;
    this.schema = schema;
    this.name = schema.name;
    this.maxRows = maxRows;
    this.#names.forEach((n, i) => this.#colIndex.set(n, i));
    this.#cols = this.#names.map((n) => allocColumn(schema.columns[n] as ColumnType, cap));
    this.#gen = new Uint8Array(cap);
    this.#live = new Uint8Array(cap);
    this.#free = new Uint32Array(cap);
    this.segmentNames = [...this.#names, '$meta', '$gen', '$live', '$free'];
    this.#view = makeView(this);
  }

  get count(): number {
    return this.#count;
  }
  get highWater(): number {
    return this.#highWater;
  }
  get capacity(): number {
    return this.#gen.length;
  }

  alloc(): Handle<S['name']> {
    this.#readOnly.check('alloc', this.name);
    let i: number;
    if (this.#freeTop > 0) {
      this.#freeTop -= 1;
      i = this.#free[this.#freeTop] ?? 0;
    } else {
      if (this.#highWater >= this.maxRows) {
        throw new KernelError('overflow', `table '${this.name}' is full (${this.maxRows} rows)`);
      }
      i = this.#highWater;
      if (i >= this.capacity) this.#grow();
      this.#highWater += 1;
    }
    this.#live[i] = 1;
    this.#count += 1;
    return makeHandle<S['name']>(i, this.#gen[i] ?? 0);
  }

  free(h: Handle<S['name']>): void {
    this.#readOnly.check('free', this.name);
    const i = this.index(h);
    for (const c of this.#cols) c[i] = 0;
    this.#live[i] = 0;
    this.#gen[i] = nextGeneration(this.#gen[i] ?? 0);
    this.#free[this.#freeTop] = i;
    this.#freeTop += 1;
    this.#count -= 1;
  }

  isLive(h: Handle<S['name']>): boolean {
    const i = handleIndex(h);
    return i < this.#highWater && this.#live[i] === 1 && this.#gen[i] === handleGen(h);
  }

  index(h: Handle<S['name']>): number {
    const i = handleIndex(h);
    if (i > MAX_INDEX || i >= this.#highWater) {
      throw new KernelError('range', `handle 0x${(h >>> 0).toString(16)} does not name a slot of '${this.name}'`);
    }
    if (this.#live[i] !== 1 || this.#gen[i] !== handleGen(h)) {
      throw new KernelError('stale-handle', `stale handle 0x${(h >>> 0).toString(16)} for '${this.name}'`);
    }
    return i;
  }

  col<K extends ColumnName<S>>(name: K): MutableColumn<S['columns'][K]> {
    this.#readOnly.check('col', this.name);
    return this.#cols[this.#column(name)] as MutableColumn<S['columns'][K]>;
  }

  view(): ReadonlyTable<S, D> {
    return this.#view;
  }

  forEachLive(fn: (index: number, h: Handle<S['name']>) => void): void {
    const live = this.#live;
    const gen = this.#gen;
    const hw = this.#highWater;
    for (let i = 0; i < hw; i++) {
      if (live[i] === 1) fn(i, makeHandle<S['name']>(i, gen[i] ?? 0));
    }
  }

  /** Read-only value at slot `i` of column `c` (used by views). */
  readAt(c: number, i: number): number {
    if (!(i >= 0 && i < this.#highWater && Number.isInteger(i))) {
      throw new KernelError('range', `slot ${i} outside '${this.name}' used range 0..${this.#highWater}`);
    }
    return this.#cols[c]?.[i] ?? 0;
  }

  /** Column position of `name`; throws `KernelError('range')` for an unknown column. */
  columnIndex(name: string): number {
    return this.#column(name);
  }

  /**
   * Emits the table's segments. f64 columns go out with every NaN canonical (a copy is made only
   * when a column holds a non-canonical NaN; the column itself is not changed), so hashes, the
   * ownership audit and snapshots never see a CPU-specific NaN bit pattern (hash/nan.ts). With
   * `f64`, f64 columns go to it raw instead (see `StoreSegments.forEachSegment`).
   */
  forEachSegment(fn: (segment: number, bytes: Uint8Array) => void, f64?: RawF64Segment): void {
    const hw = this.#highWater;
    let s = 0;
    for (const c of this.#cols) {
      if (!(c instanceof Float64Array)) fn(s, columnBytes(c, hw));
      else if (f64 !== undefined) f64(s, c, hw);
      else fn(s, canonicalF64Bytes(c, hw));
      s++;
    }
    this.#meta[0] = hw;
    this.#meta[1] = this.#count;
    this.#meta[2] = this.#freeTop;
    fn(s++, columnBytes(this.#meta, 3));
    fn(s++, columnBytes(this.#gen, hw));
    fn(s++, columnBytes(this.#live, hw));
    fn(s, columnBytes(this.#free, this.#freeTop));
  }

  /**
   * Validates a snapshot of this table's segments (in `segmentNames` order, as `forEachSegment`
   * produces them) and returns a function that installs it. Nothing changes until that function is
   * called, so a caller restoring several stores can validate all of them first (PHASE_0_PLAN
   * §4.6, T4.1). Throws `KernelError('range')` for anything that is not a state this table could
   * have reached: wrong segment count or sizes, `highWater > maxRows`, live flags other than 0/1, a
   * free list that is not exactly the non-live slots, or a non-zero freed row (I1–I4).
   */
  prepareRestore(segments: readonly Uint8Array[]): () => void {
    const nCols = this.#names.length;
    requireRange(segments.length === nCols + 4, `table '${this.name}': expected ${nCols + 4} segments, got ${segments.length}`);
    const seg = (k: number): Uint8Array => segments[k] as Uint8Array;
    const meta = new Uint32Array(3);
    copyBytes(meta, seg(nCols), 3, `${this.name}.$meta`);
    const hw = meta[0] ?? 0;
    const count = meta[1] ?? 0;
    const freeTop = meta[2] ?? 0;
    requireRange(hw <= this.maxRows, `table '${this.name}': highWater ${hw} exceeds maxRows ${this.maxRows}`);
    requireRange(count <= hw && freeTop === hw - count, `table '${this.name}': inconsistent counts (highWater ${hw}, count ${count}, free ${freeTop})`);
    const cap = Math.min(this.maxRows, Math.max(MIN_CAPACITY, hw));
    const cols = this.#names.map((n, c) => {
      const col = allocColumn(this.schema.columns[n] as ColumnType, cap);
      copyBytes(col, seg(c), hw, `${this.name}.${n}`);
      return col;
    });
    const gen = new Uint8Array(cap);
    const live = new Uint8Array(cap);
    const free = new Uint32Array(cap);
    copyBytes(gen, seg(nCols + 1), hw, `${this.name}.$gen`);
    copyBytes(live, seg(nCols + 2), hw, `${this.name}.$live`);
    copyBytes(free, seg(nCols + 3), freeTop, `${this.name}.$free`);
    let liveCount = 0;
    for (let i = 0; i < hw; i++) {
      const f = live[i] ?? 0;
      requireRange(f === 0 || f === 1, `table '${this.name}': live flag ${f} at slot ${i}`);
      liveCount += f;
    }
    requireRange(liveCount === count, `table '${this.name}': ${liveCount} live flags but count ${count}`);
    const seen = new Uint8Array(hw);
    for (let k = 0; k < freeTop; k++) {
      const i = free[k] ?? 0;
      requireRange(i < hw && live[i] === 0 && seen[i] === 0, `table '${this.name}': bad free-list entry ${i}`);
      seen[i] = 1;
    }
    // I4, bitwise: a freed row is all zero bytes (so -0 and NaN are rejected too).
    cols.forEach((col, c) => {
      const bytes = seg(c);
      const w = col.BYTES_PER_ELEMENT;
      for (let i = 0; i < hw; i++) {
        if (live[i] === 1) continue;
        for (let b = i * w; b < (i + 1) * w; b++) {
          requireRange(bytes[b] === 0, `table '${this.name}': freed row ${i} of '${this.#names[c] ?? ''}' is not zero`);
        }
      }
    });
    // Restored f64 state holds only the canonical NaN, whatever bits the snapshot carried.
    for (const col of cols) if (col instanceof Float64Array) canonicalizeNaNs(col, hw);
    return () => {
      this.#cols = cols;
      this.#gen = gen;
      this.#live = live;
      this.#free = free;
      this.#freeTop = freeTop;
      this.#count = count;
      this.#highWater = hw;
    };
  }

  /** Verifies I1–I4. Returns the list of violations (empty when consistent). O(capacity). */
  checkInvariants(): string[] {
    const out: string[] = [];
    const hw = this.#highWater;
    if (!(this.#count >= 0 && this.#count <= hw && hw <= this.capacity && this.capacity <= this.maxRows)) {
      out.push(`I1: count=${this.#count} highWater=${hw} capacity=${this.capacity} maxRows=${this.maxRows}`);
    }
    let live = 0;
    for (let i = 0; i < hw; i++) if (this.#live[i] === 1) live += 1;
    for (let i = hw; i < this.capacity; i++) if (this.#live[i] !== 0) out.push(`I2: live flag above highWater at ${i}`);
    if (live !== this.#count) out.push(`I2: ${live} live flags but count=${this.#count}`);
    const seen = new Uint8Array(hw);
    for (let k = 0; k < this.#freeTop; k++) {
      const i = this.#free[k] ?? 0;
      if (i >= hw || this.#live[i] === 1 || seen[i] === 1) out.push(`I3: bad free-list entry ${i}`);
      else seen[i] = 1;
    }
    if (this.#freeTop !== hw - this.#count) out.push(`I3: free list has ${this.#freeTop}, expected ${hw - this.#count}`);
    for (let i = 0; i < hw; i++) {
      if (this.#live[i] === 1) continue;
      for (const c of this.#cols) if (c[i] !== 0) out.push(`I4: freed row ${i} not cleared`);
    }
    return out;
  }

  #column(name: string): number {
    const c = this.#colIndex.get(name);
    if (c === undefined) throw new KernelError('range', `unknown column '${this.name}.${name}'`);
    return c;
  }

  #grow(): void {
    const cap = Math.min(this.maxRows, this.capacity * 2);
    this.#cols = this.#cols.map((c) => growColumn(c, cap));
    this.#gen = growColumn(this.#gen, cap);
    this.#live = growColumn(this.#live, cap);
    this.#free = growColumn(this.#free, cap);
  }
}

class ColumnView implements ReadonlyColumn {
  readonly #t: SoaTable<TableSchema, string>;
  readonly #c: number;
  constructor(t: SoaTable<TableSchema, string>, c: number) {
    this.#t = t;
    this.#c = c;
  }
  get(i: number): number {
    return this.#t.readAt(this.#c, i);
  }
  get length(): number {
    return this.#t.highWater;
  }
}

function makeView<S extends TableSchema, D extends string>(t: SoaTable<S, D>): ReadonlyTable<S, D> {
  const cols = t.schema.columns;
  const views = Object.keys(cols).map((_, c) => new ColumnView(t as unknown as SoaTable<TableSchema, string>, c));
  const view: ReadonlyTable<S, D> = {
    owner: t.owner,
    schema: t.schema,
    get count() {
      return t.count;
    },
    get highWater() {
      return t.highWater;
    },
    get capacity() {
      return t.capacity;
    },
    isLive: (h) => t.isLive(h),
    index: (h) => t.index(h),
    col: (name) => views[t.columnIndex(name)] as ReadonlyColumn,
    forEachLive: (fn) => t.forEachLive(fn),
  };
  return Object.freeze(view);
}
