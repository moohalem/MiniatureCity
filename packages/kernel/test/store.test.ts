import { describe, expect, it } from 'vitest';
import {
  defineSchema,
  handleGen,
  handleIndex,
  KernelError,
  makeHandle,
  MAX_ARENA_LENGTH,
  MAX_INDEX,
  MAX_ROWS,
  NULL_HANDLE,
  hashState,
  StoreRegistry,
  type Handle,
  type OwnerToken,
  type ReadonlyArena,
  type ReadonlyTable,
} from '../src/index.js';

const ALL = defineSchema({
  name: 'thing',
  version: 2,
  columns: { a: 'u8', b: 'u16', c: 'u32', d: 'i32', e: 'f64', ref: 'handle' },
} as const);
type Thing = typeof ALL;

function setup(opts?: { initialCapacity?: number; maxRows?: number }) {
  const reg = new StoreRegistry();
  const tok = reg.registerDomain('owner', 0);
  const t = reg.createTable(tok, ALL, opts);
  return { reg, tok, t };
}

const code = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};

describe('Table: normal use', () => {
  it('starts empty and allocates zeroed rows with dense ascending indices', () => {
    const { t } = setup();
    expect([t.count, t.highWater, t.capacity]).toEqual([0, 0, 64]);
    const hs = [t.alloc(), t.alloc(), t.alloc()];
    expect(hs.map((h) => handleIndex(h))).toEqual([0, 1, 2]);
    expect(hs.map((h) => handleGen(h))).toEqual([0, 0, 0]);
    expect([t.count, t.highWater]).toEqual([3, 3]);
    for (const k of ['a', 'b', 'c', 'd', 'e', 'ref'] as const) expect(t.col(k)[1]).toBe(0);
  });

  it('stores every column type with its typed-array semantics', () => {
    const { t } = setup();
    const i = t.index(t.alloc());
    t.col('a')[i] = 300; // u8 wraps
    t.col('b')[i] = 70000; // u16 wraps
    t.col('c')[i] = -1; // u32 wraps
    t.col('d')[i] = 0x8000_0000; // i32 wraps
    t.col('e')[i] = 0.1;
    t.col('ref')[i] = NULL_HANDLE;
    expect([t.col('a')[i], t.col('b')[i], t.col('c')[i], t.col('d')[i], t.col('e')[i], t.col('ref')[i]]).toEqual([
      44, 4464, 0xffff_ffff, -0x8000_0000, 0.1, 0xffff_ffff,
    ]);
    expect(t.col('a')).toBeInstanceOf(Uint8Array);
    expect(t.col('b')).toBeInstanceOf(Uint16Array);
    expect(t.col('d')).toBeInstanceOf(Int32Array);
    expect(t.col('e')).toBeInstanceOf(Float64Array);
    expect(t.col('ref')).toBeInstanceOf(Uint32Array);
  });

  it('free clears the row, bumps the generation and reuses slots LIFO', () => {
    const { t } = setup();
    const [h0, h1, h2] = [t.alloc(), t.alloc(), t.alloc()];
    t.col('e')[t.index(h1)] = 5;
    t.free(h1);
    t.free(h0);
    expect([t.count, t.highWater, t.isLive(h1), t.isLive(h0), t.isLive(h2)]).toEqual([1, 3, false, false, true]);
    expect(t.col('e')[1]).toBe(0);
    const r0 = t.alloc();
    const r1 = t.alloc();
    expect([handleIndex(r0), handleGen(r0), handleIndex(r1), handleGen(r1)]).toEqual([0, 1, 1, 1]);
    expect(t.alloc()).toBe(makeHandle(3, 0));
    expect(t.checkInvariants()).toEqual([]);
  });

  it('iterates live rows in ascending index whatever the allocation history', () => {
    const { t } = setup();
    const hs = Array.from({ length: 6 }, () => t.alloc());
    for (const k of [4, 1, 2]) t.free(hs[k] ?? NULL_HANDLE);
    t.alloc(); // reuses 2
    const seen: number[] = [];
    t.forEachLive((i, h) => {
      expect(handleIndex(h)).toBe(i);
      seen.push(i);
    });
    expect(seen).toEqual([0, 2, 3, 5]);
    const fromView: number[] = [];
    t.view().forEachLive((i) => fromView.push(i));
    expect(fromView).toEqual(seen);
  });

  it('grows by doubling, preserving data, and invalidates cached columns', () => {
    const { t } = setup({ initialCapacity: 0 });
    expect(t.capacity).toBe(16);
    const before = t.col('c');
    for (let n = 0; n < 40; n++) {
      // alloc first: in `t.col('c')[t.index(t.alloc())]` JS reads col() before alloc() can grow it.
      const i = t.index(t.alloc());
      t.col('c')[i] = n * 11;
    }
    expect(t.capacity).toBe(64);
    expect(t.col('c')).not.toBe(before);
    expect(Array.from(t.col('c').subarray(0, 40))).toEqual(Array.from({ length: 40 }, (_, n) => n * 11));
    expect(t.checkInvariants()).toEqual([]);
  });
});

describe('Table: invalid handles, limits and validation', () => {
  it('rejects null, reserved, never-allocated and stale handles', () => {
    const { t } = setup();
    const h = t.alloc();
    const reserved = (((3 << 24) | 0xffffff) >>> 0) as Handle<'thing'>;
    for (const bad of [NULL_HANDLE as Handle<'thing'>, reserved, makeHandle<'thing'>(5, 0)]) {
      expect(t.isLive(bad)).toBe(false);
      expect(code(() => t.index(bad))).toBe('range');
      expect(code(() => t.free(bad))).toBe('range');
    }
    t.free(h);
    expect(code(() => t.free(h))).toBe('stale-handle'); // double free
    expect(code(() => t.index(h))).toBe('stale-handle');
    const h2 = t.alloc();
    expect(code(() => t.index(makeHandle(handleIndex(h2), 7)))).toBe('stale-handle'); // wrong generation
    expect([t.count, t.checkInvariants()]).toEqual([1, []]);
  });

  it('wraps generations after 256 reuses of a slot (documented 8-bit limit)', () => {
    const { t } = setup();
    const first = t.alloc();
    let h = first;
    for (let k = 0; k < 256; k++) {
      t.free(h);
      h = t.alloc();
    }
    expect(h).toBe(first);
  });

  it('throws overflow at maxRows and still reuses freed rows', () => {
    const { t } = setup({ maxRows: 20, initialCapacity: 0 });
    const hs = Array.from({ length: 20 }, () => t.alloc());
    expect(t.capacity).toBe(20); // doubling is capped at maxRows
    expect(code(() => t.alloc())).toBe('overflow');
    t.free(hs[7] ?? NULL_HANDLE);
    expect(handleIndex(t.alloc())).toBe(7);
    expect(t.checkInvariants()).toEqual([]);
  });

  it('accepts the maximum supported handle index', () => {
    expect(MAX_ROWS).toBe(MAX_INDEX + 1);
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('owner', 0);
    const t = reg.createTable(tok, defineSchema({ name: 'big', version: 0, columns: { x: 'u8' } } as const), {
      initialCapacity: MAX_ROWS,
    });
    expect(t.capacity).toBe(MAX_ROWS);
    expect(t.view().capacity).toBe(MAX_ROWS);
  });

  it('validates options and schemas', () => {
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('owner', 0);
    const mk = (schema: unknown, opts?: object) => () => reg.createTable(tok, schema as Thing, opts);
    for (const opts of [{ initialCapacity: -1 }, { initialCapacity: 1.5 }, { initialCapacity: Number.NaN }, { maxRows: 0 }, { maxRows: MAX_ROWS + 1 }, { maxRows: 4, initialCapacity: 5 }]) {
      expect(code(mk({ name: 'okname', version: 1, columns: { x: 'u8' } }, opts))).toBe('range');
    }
    expect(code(mk({ name: 'Bad', version: 1, columns: { x: 'u8' } }))).toBe('range');
    expect(code(mk({ name: 'ok', version: -1, columns: { x: 'u8' } }))).toBe('range');
    expect(code(mk({ name: 'ok', version: 1, columns: {} }))).toBe('range');
    expect(code(mk({ name: 'ok', version: 1, columns: { '0': 'u8' } }))).toBe('range');
    expect(code(mk({ name: 'ok', version: 1, columns: { x: 'f32' } }))).toBe('range');
  });

  it('rejects unknown column names and out-of-range view reads', () => {
    const { t } = setup();
    t.alloc();
    expect(code(() => t.col('nope' as 'a'))).toBe('range');
    const v = t.view();
    expect(code(() => v.col('nope' as 'a'))).toBe('range');
    expect(code(() => v.col('a').get(1))).toBe('range');
    expect(code(() => v.col('a').get(-1))).toBe('range');
    expect(code(() => v.col('a').get(0.5))).toBe('range');
  });
});

describe('Table schemas are immutable snapshots (review on PR #5)', () => {
  it('mutating the original schema after registration does not change the table', () => {
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('owner', 0);
    const input = { name: 'mut', version: 1, columns: { x: 'u32', y: 'f64' } } as { name: string; version: number; columns: Record<string, string> };
    const t = reg.createTable(tok, input as unknown as Thing);
    const h = t.alloc();
    input.name = 'renamed';
    input.version = 99;
    input.columns['x'] = 'u8';
    input.columns['z'] = 'u32';
    delete input.columns['y'];
    expect(t.schema).not.toBe(input);
    expect(t.schema).toEqual({ name: 'mut', version: 1, columns: { x: 'u32', y: 'f64' } });
    expect(Object.keys(t.view().schema.columns)).toEqual(['x', 'y']);
    expect(reg.table('mut')).toBe(t.view());
    expect(() => reg.table('renamed')).toThrow(KernelError);
    // Columns still match the snapshot: x is u32 and y exists.
    t.col('x' as 'a')[t.index(h)] = 70000;
    expect(t.view().col('x' as 'a').get(0)).toBe(70000);
    expect(t.view().col('y' as 'a').get(0)).toBe(0);
    expect(t.checkInvariants()).toEqual([]);
    reg.seal();
    const before = hashState(reg).global;
    input.columns['x'] = 'f64';
    expect(hashState(reg).global).toBe(before);
  });

  it('exposes a frozen schema and frozen columns that cannot be modified at runtime', () => {
    const { t } = setup();
    for (const schema of [t.schema, t.view().schema]) {
      expect(Object.isFrozen(schema)).toBe(true);
      expect(Object.isFrozen(schema.columns)).toBe(true);
      expect(() => {
        (schema as { name: string }).name = 'other';
      }).toThrow(TypeError); // ES modules are strict mode
      expect(() => {
        (schema.columns as Record<string, string>)['a'] = 'f64';
      }).toThrow(TypeError);
      expect(() => {
        (schema.columns as Record<string, string>)['extra'] = 'u8';
      }).toThrow(TypeError);
    }
    expect(t.schema.name).toBe('thing');
    expect(t.col('a')).toBeInstanceOf(Uint8Array);
  });

  it('defineSchema returns a frozen copy with the same contents', () => {
    const raw = { name: 'ds', version: 3, columns: { p: 'u16' } } as const;
    const s = defineSchema(raw);
    expect(s).not.toBe(raw);
    expect(s).toEqual(raw);
    expect([Object.isFrozen(s), Object.isFrozen(s.columns)]).toEqual([true, true]);
  });

  it('rejects schemas whose name or columns are not the right kind of value', () => {
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('owner', 0);
    expect(() => reg.createTable(tok, { name: 'nocols', version: 1, columns: null } as unknown as Thing)).toThrow(KernelError);
    expect(() => reg.createTable(tok, { name: 7, version: 1, columns: { x: 'u8' } } as unknown as Thing)).toThrow(KernelError);
  });
});

describe('Read-only views', () => {
  it('reflect the owner state live, across growth, without exposing arrays', () => {
    const { t } = setup({ initialCapacity: 0 });
    const v = t.view();
    expect(t.view()).toBe(v); // one cached object, no allocation per call
    const e = v.col('e');
    expect(e.length).toBe(0);
    for (let n = 0; n < 20; n++) {
      const i = t.index(t.alloc());
      t.col('e')[i] = n + 0.5;
    }
    expect([e.length, e.get(19), v.count, v.highWater, v.owner]).toEqual([20, 19.5, 20, 20, 'owner']);
    expect(v.isLive(makeHandle(3, 0))).toBe(true);
    expect(v.index(makeHandle(3, 0))).toBe(3);
    expect(Object.isFrozen(v)).toBe(true);
    expect(Object.keys(v)).not.toContain('alloc');
    expect('set' in e).toBe(false);
  });

  it('have no mutators at the type level', () => {
    const { t } = setup();
    const v: ReadonlyTable<Thing> = t.view();
    const accept = (_: unknown) => undefined;
    // @ts-expect-error read-only tables have no alloc
    accept(v.alloc);
    // @ts-expect-error read-only tables have no free
    accept(v.free);
    // @ts-expect-error read-only columns have no index assignment
    v.col('a')[0] = 1;
    // @ts-expect-error read-only columns have no set
    accept(v.col('a').set);
    // @ts-expect-error a Table is not a ReadonlyTable (its col returns the raw array)
    const leaked: ReadonlyTable<Thing> = t;
    accept(leaked);
  });
});

describe('Arena', () => {
  function arena(opts?: { initialCapacity?: number; maxLength?: number }) {
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('owner', 0);
    return reg.createArena(tok, 'paths', 'f64', opts);
  }

  it('pushes, reads, writes and releases blocks', () => {
    const a = arena();
    const b1 = a.push([1, 2, 3]);
    const b2 = a.push(new Float64Array([4.5, 5.5]));
    expect([b1, b2, a.top]).toEqual([{ offset: 0, length: 3 }, { offset: 3, length: 2 }, 5]);
    const s = a.read(b2.offset, b2.length);
    expect([s.length, s.get(0), s.get(1)]).toEqual([2, 4.5, 5.5]);
    a.set(b1.offset, 2, 9);
    expect([a.get(0, 2), a.data[2], a.view().get(0, 2)]).toEqual([9, 9, 9]);
    a.release(b1.offset, b1.length);
    expect(Array.from(a.data.subarray(0, 3))).toEqual([0, 0, 0]);
    expect(a.push([7, 7]).offset).toBe(0); // first fit
    expect(a.push([8, 8]).offset).toBe(5); // remaining gap of 1 is too small
    expect(a.checkInvariants()).toEqual([]);
  });

  it('coalesces neighbours and lowers top when the tail is released', () => {
    const a = arena();
    const bs = [a.push([1]), a.push([2, 2]), a.push([3, 3, 3]), a.push([4])];
    a.release(bs[1]?.offset ?? 0, 2);
    a.release(bs[0]?.offset ?? 0, 1); // merges with the right neighbour
    expect(a.checkInvariants()).toEqual([]);
    expect(a.push([5, 5, 5]).offset).toBe(0); // one coalesced range of 3
    a.release(bs[3]?.offset ?? 0, 1);
    expect(a.top).toBe(6);
    a.release(bs[2]?.offset ?? 0, 3);
    expect([a.top, a.blocks]).toEqual([3, 1]);
    a.release(0, 3);
    expect([a.top, a.blocks, a.checkInvariants()]).toEqual([0, 0, []]);
  });

  it('handles zero-length blocks', () => {
    const a = arena();
    expect(a.push([])).toEqual({ offset: 0, length: 0 });
    expect(a.read(123, 0).length).toBe(0);
    a.release(0, 0);
    expect([a.top, a.blocks]).toEqual([0, 0]);
  });

  it('rejects double release, partial ranges and out-of-range access', () => {
    const a = arena();
    const b = a.push([1, 2, 3]);
    a.push([4]);
    expect(code(() => a.release(b.offset, 2))).toBe('state');
    expect(code(() => a.read(b.offset + 1, 2))).toBe('state');
    expect(code(() => a.release(99, 1))).toBe('state');
    expect(code(() => a.release(-1, 1))).toBe('range');
    expect(code(() => a.release(0, 1.5))).toBe('range');
    expect(code(() => a.get(b.offset, 3))).toBe('range');
    expect(code(() => a.set(b.offset + 1, 0, 1))).toBe('range');
    expect(code(() => a.get(50, 0))).toBe('range');
    a.release(b.offset, b.length);
    expect(code(() => a.release(b.offset, b.length))).toBe('state');
    expect(a.checkInvariants()).toEqual([]);
  });

  it('validates push lengths before changing any state (review on PR #5)', () => {
    const a = arena({ maxLength: 100 });
    const b = a.push([1, 2]);
    a.push([3]);
    a.release(b.offset, b.length); // leaves a free range at 0..2
    const snapshot = () => [a.top, a.blocks, a.capacity, a.checkInvariants(), Array.from(a.data.subarray(0, 4))];
    const before = snapshot();
    for (const length of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 53, '3', undefined]) {
      expect(code(() => a.push({ length } as unknown as ArrayLike<number>))).toBe('range');
      expect(snapshot()).toEqual(before);
    }
    expect(code(() => a.push({ length: 1000 }))).toBe('overflow');
    expect(snapshot()).toEqual(before);
    expect(a.push([7, 8]).offset).toBe(0); // first fit still reuses the free range
    expect(a.checkInvariants()).toEqual([]);
  });

  it('leaves the allocator unchanged when reading an input element throws (review on PR #5)', () => {
    /** An input of `length` elements whose element `k` throws when read; the others are 9. */
    const throwingAt = (length: number, k: number): ArrayLike<number> =>
      new Proxy({ length } as ArrayLike<number>, {
        get: (target, prop) => {
          if (prop === String(k)) throw new RangeError('input read failed');
          return prop === 'length' ? target.length : 9;
        },
      });
    for (const reuse of [true, false]) {
      const a = arena({ initialCapacity: 0 });
      const first = a.push([1, 2, 3, 4]);
      a.push([5]);
      if (reuse) a.release(first.offset, first.length); // free range 0..4, live block at 4
      const state = () => [a.top, a.blocks, a.checkInvariants(), Array.from(a.data)];
      const before = state();
      // Reuse: fits the free range at 0. Tail: 70 elements > capacity 64, so the arena grows first.
      const bad = reuse ? throwingAt(3, 2) : throwingAt(70, 40);
      expect(() => a.push(bad)).toThrow(RangeError);
      const after = state();
      expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
      const data = after[3] as number[];
      expect(data.slice(0, (before[3] as number[]).length)).toEqual(before[3]);
      expect(data.slice((before[3] as number[]).length).every((v) => v === 0)).toBe(true); // growth tail stays zero
      // A symbol cannot become a number (TypeError): same guarantee.
      expect(() => a.push([1, Symbol('s') as unknown as number])).toThrow(TypeError);
      expect(state().slice(0, 3)).toEqual(before.slice(0, 3));
      expect(a.push([6, 6, 6]).offset).toBe(reuse ? 0 : 5); // first fit unchanged
      expect(a.checkInvariants()).toEqual([]);
    }
  });

  it('grows by doubling up to maxLength, then throws overflow', () => {
    const a = arena({ initialCapacity: 0, maxLength: 100 });
    expect(a.capacity).toBe(64);
    a.push(new Float64Array(70).fill(1));
    expect(a.capacity).toBe(100);
    expect(code(() => a.push(new Float64Array(31)))).toBe('overflow');
    a.push(new Float64Array(30).fill(2));
    expect([a.top, a.checkInvariants()]).toEqual([100, []]);
  });

  it('validates construction', () => {
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('owner', 0);
    expect(code(() => reg.createArena(tok, 'Bad', 'u32'))).toBe('range');
    expect(code(() => reg.createArena(tok, 'x1', 'u8' as 'u32'))).toBe('range');
    expect(code(() => reg.createArena(tok, 'x2', 'u32', { maxLength: MAX_ARENA_LENGTH + 1 }))).toBe('range');
    expect(code(() => reg.createArena(tok, 'x3', 'u32', { maxLength: 10, initialCapacity: 11 }))).toBe('range');
    const ok = reg.createArena(tok, 'x4', 'i32', { maxLength: 10 });
    expect([ok.capacity, ok.type, ok.data]).toEqual([10, 'i32', new Int32Array(10)]);
  });

  it('views are read-only and live', () => {
    const a = arena();
    const v: ReadonlyArena = a.view();
    const b = a.push([3, 4]);
    expect([v.top, v.read(b.offset, b.length).get(1), v.owner, v.name, v.type]).toEqual([2, 4, 'owner', 'paths', 'f64']);
    expect(Object.isFrozen(v)).toBe(true);
    const accept = (_: unknown) => undefined;
    // @ts-expect-error read-only arenas have no push
    accept(v.push);
    // @ts-expect-error read-only arenas have no release
    accept(v.release);
  });
});

describe('StoreRegistry and owner tokens', () => {
  it('issues one token per domain and rejects forged or foreign tokens', () => {
    const reg = new StoreRegistry();
    const tok = reg.registerDomain('alpha', 0);
    expect(tok.domain).toBe('alpha');
    expect(Object.isFrozen(tok)).toBe(true);
    expect(code(() => reg.registerDomain('alpha', 1))).toBe('state');
    const forged = Object.freeze({ domain: 'alpha' }) as unknown as OwnerToken<'alpha'>;
    expect(code(() => reg.createTable(forged, ALL))).toBe('state');
    const other = new StoreRegistry().registerDomain('alpha', 0);
    expect(code(() => reg.createTable(other, ALL))).toBe('state');
    // @ts-expect-error an object literal is not an OwnerToken
    const literal: OwnerToken<'alpha'> = { domain: 'alpha' };
    expect(literal.domain).toBe('alpha');
  });

  it('validates names and orders, and keeps store names unique', () => {
    const reg = new StoreRegistry();
    expect(code(() => reg.registerDomain('Bad', 0))).toBe('range');
    expect(code(() => reg.registerDomain('ok', 0.5))).toBe('range');
    const a = reg.registerDomain('alpha', 0);
    const b = reg.registerDomain('beta', 0);
    reg.createTable(a, ALL);
    expect(code(() => reg.createTable(b, ALL))).toBe('state');
    expect(code(() => reg.createArena(b, 'thing', 'u32'))).toBe('state');
  });

  it('serves read-only views by name to other domains', () => {
    const reg = new StoreRegistry();
    const a = reg.registerDomain('alpha', 0);
    const t = reg.createTable(a, ALL);
    const ar = reg.createArena(a, 'paths', 'u32');
    expect(reg.table<Thing>('thing')).toBe(t.view());
    expect(reg.arena('paths')).toBe(ar.view());
    expect(code(() => reg.table('nope'))).toBe('range');
    expect(code(() => reg.arena('nope'))).toBe('range');
  });

  it('seals: fixed order by (order, name, registration), no registration afterwards', () => {
    const reg = new StoreRegistry();
    expect(reg.sealed).toBe(false);
    expect(code(() => reg.stores())).toBe('state');
    expect(code(() => reg.domains())).toBe('state');
    const z = reg.registerDomain('zeta', 5);
    const a = reg.registerDomain('alpha', 5);
    const m = reg.registerDomain('mid', -3);
    reg.registerDomain('empty', 7);
    reg.createArena(z, 'zpath', 'u32');
    reg.createTable(z, defineSchema({ name: 'zt', version: 0, columns: { x: 'u8' } }));
    reg.createTable(a, defineSchema({ name: 'at', version: 0, columns: { x: 'u8' } }));
    reg.createTable(m, defineSchema({ name: 'mt', version: 0, columns: { x: 'u8' } }));
    reg.seal();
    reg.seal(); // idempotent
    expect(reg.sealed).toBe(true);
    expect(reg.domains()).toEqual(['mid', 'alpha', 'zeta', 'empty']);
    expect(reg.stores().map((s) => [s.domainId, s.storeId, s.kind, s.store.name])).toEqual([
      [0, 0, 'table', 'mt'],
      [1, 0, 'table', 'at'],
      [2, 0, 'arena', 'zpath'],
      [2, 1, 'table', 'zt'],
    ]);
    expect(code(() => reg.registerDomain('late', 0))).toBe('state');
    expect(code(() => reg.createTable(z, ALL))).toBe('state');
    // Rows can still be allocated after sealing.
    expect(() => (reg.stores()[3]?.store as unknown as { alloc(): number }).alloc()).not.toThrow();
  });
});
