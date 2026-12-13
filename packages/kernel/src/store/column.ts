/**
 * Column types for SoA stores (ARCHITECTURE.md §8, ADR-010).
 *
 * A `MutableColumn<T>` is the raw typed array, so owner code indexes it directly with no wrapper
 * cost. It is reachable only through the owning domain's `Table` (see `table.ts`). Other domains
 * receive a `ReadonlyColumn`, which has `get` and `length` and no way to reach the array.
 */
import { KernelError, requireRange } from '../errors.js';

export type ColumnType = 'u8' | 'u16' | 'u32' | 'i32' | 'f64' | 'handle';

export interface ColumnArrays {
  u8: Uint8Array;
  u16: Uint16Array;
  u32: Uint32Array;
  i32: Int32Array;
  f64: Float64Array;
  /** Generational handles (`Handle<T>`), stored as unsigned 32-bit integers. */
  handle: Uint32Array;
}

/** The owner's view of a column: the typed array itself. Replaced when the table grows. */
export type MutableColumn<T extends ColumnType> = ColumnArrays[T];

export type AnyColumn = ColumnArrays[ColumnType];

/** What a non-owner sees: values by slot index over the table's used range, no mutators. */
export interface ReadonlyColumn {
  /** Value at slot `i`. Throws `KernelError('range')` unless `0 <= i < length`. */
  get(i: number): number;
  /** The table's used range (`highWater`), not its capacity. */
  readonly length: number;
}

/** A read-only window onto an arena block. */
export interface ReadonlyColumnSlice {
  get(i: number): number;
  readonly length: number;
}

export const COLUMN_TYPES: readonly ColumnType[] = ['u8', 'u16', 'u32', 'i32', 'f64', 'handle'];

export function isColumnType(t: unknown): t is ColumnType {
  return typeof t === 'string' && (COLUMN_TYPES as readonly string[]).includes(t);
}

export function allocColumn<T extends ColumnType>(type: T, length: number): MutableColumn<T> {
  switch (type) {
    case 'u8':
      return new Uint8Array(length) as MutableColumn<T>;
    case 'u16':
      return new Uint16Array(length) as MutableColumn<T>;
    case 'u32':
    case 'handle':
      return new Uint32Array(length) as MutableColumn<T>;
    case 'i32':
      return new Int32Array(length) as MutableColumn<T>;
    case 'f64':
      return new Float64Array(length) as MutableColumn<T>;
  }
  throw new KernelError('range', `unknown column type: ${String(type)}`);
}

/** A copy of `col` with `length` elements (zero-filled past the old length). */
export function growColumn<C extends AnyColumn>(col: C, length: number): C {
  const Ctor = col.constructor as new (n: number) => C;
  const next = new Ctor(length);
  next.set(col as never);
  return next;
}

/** Bytes of `col[0..count)` without copying (little-endian platform, asserted in kernel/hash). */
export function columnBytes(col: AnyColumn, count: number): Uint8Array {
  requireRange(count >= 0 && count <= col.length, `column range out of bounds: ${count}`);
  return new Uint8Array(col.buffer, col.byteOffset, count * col.BYTES_PER_ELEMENT);
}

/** Identifier rule for schema, column and store names: deterministic key order, no integer-like keys. */
export const NAME_PATTERN = /^[a-z][A-Za-z0-9_]*$/;
