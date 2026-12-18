import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { defineSchema, handleIndex, hashState, StoreRegistry, type ArenaBlock, type Handle } from '../src/index.js';

const SCHEMA = defineSchema({ name: 'row', version: 1, columns: { v: 'u32', w: 'f64' } } as const);

type Op = { kind: 'alloc'; value: number } | { kind: 'free'; pick: number } | { kind: 'write'; pick: number; value: number };

const ops = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant('alloc' as const), value: fc.integer({ min: 1, max: 0xffff }) }),
    fc.record({ kind: fc.constant('free' as const), pick: fc.nat() }),
    fc.record({ kind: fc.constant('write' as const), pick: fc.nat(), value: fc.integer({ min: 1, max: 0xffff }) }),
  ),
  { maxLength: 300 },
);

function run(list: readonly Op[], initialCapacity: number) {
  const reg = new StoreRegistry();
  const tok = reg.registerDomain('owner', 0);
  const t = reg.createTable(tok, SCHEMA, { initialCapacity, maxRows: 4096 });
  reg.seal();
  const model = new Map<number, number>(); // handle → v (test-only: insertion order irrelevant here)
  const dead: Handle<'row'>[] = [];
  const live: Handle<'row'>[] = [];
  for (const op of list) {
    if (op.kind === 'alloc') {
      const h = t.alloc();
      if (model.has(h)) throw new Error(`alloc returned live handle ${h}`);
      const i = t.index(h);
      t.col('v')[i] = op.value;
      t.col('w')[i] = op.value / 3;
      model.set(h, op.value);
      live.push(h);
    } else if (live.length > 0) {
      const k = op.pick % live.length;
      const h = live[k] as Handle<'row'>;
      if (op.kind === 'free') {
        t.free(h);
        model.delete(h);
        live.splice(k, 1);
        dead.push(h);
      } else {
        t.col('v')[t.index(h)] = op.value;
        model.set(h, op.value);
      }
    }
  }
  return { reg, t, model, live, dead };
}

describe('Table properties', () => {
  it('alloc/free/write sequences keep I1–I4 and agree with a model', () => {
    fc.assert(
      fc.property(ops, fc.integer({ min: 0, max: 64 }), (list, cap) => {
        const { t, model, dead } = run(list, cap);
        expect(t.checkInvariants()).toEqual([]);
        expect(t.count).toBe(model.size);
        for (const [h, v] of model) {
          expect(t.isLive(h as Handle<'row'>)).toBe(true);
          expect(t.view().col('v').get(handleIndex(h as Handle<'row'>))).toBe(v);
        }
        for (const h of dead) if (!model.has(h)) expect(t.isLive(h)).toBe(false);
        const seen: number[] = [];
        t.forEachLive((i) => seen.push(i));
        const expected = [...model.keys()].map((h) => handleIndex(h as Handle<'row'>)).sort((a, b) => a - b);
        expect(seen).toEqual(expected);
      }),
    );
  });

  it('state hash is independent of initial capacity (slack) and deterministic across runs', () => {
    fc.assert(
      fc.property(ops, fc.integer({ min: 0, max: 64 }), fc.integer({ min: 65, max: 2048 }), (list, c1, c2) => {
        const a = run(list, c1);
        const b = run(list, c2);
        expect(hashState(a.reg).global).toBe(hashState(b.reg).global);
      }),
    );
  });
});

type AOp = { kind: 'push'; len: number; seed: number } | { kind: 'release'; pick: number } | { kind: 'set'; pick: number; i: number; value: number };

const aops = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant('push' as const), len: fc.integer({ min: 0, max: 12 }), seed: fc.integer({ min: 1, max: 1000 }) }),
    fc.record({ kind: fc.constant('release' as const), pick: fc.nat() }),
    fc.record({ kind: fc.constant('set' as const), pick: fc.nat(), i: fc.nat(), value: fc.integer({ min: 1, max: 1000 }) }),
  ),
  { maxLength: 200 },
);

function runArena(list: readonly AOp[], initialCapacity: number) {
  const reg = new StoreRegistry();
  const tok = reg.registerDomain('owner', 0);
  const a = reg.createArena(tok, 'pool', 'i32', { initialCapacity });
  reg.seal();
  const blocks: { b: ArenaBlock; data: number[] }[] = [];
  for (const op of list) {
    if (op.kind === 'push') {
      const data = Array.from({ length: op.len }, (_, k) => op.seed + k);
      const b = a.push(data);
      if (b.length > 0) blocks.push({ b, data });
    } else if (blocks.length > 0) {
      const k = op.pick % blocks.length;
      const e = blocks[k] as { b: ArenaBlock; data: number[] };
      if (op.kind === 'release') {
        a.release(e.b.offset, e.b.length);
        blocks.splice(k, 1);
      } else {
        const i = op.i % e.b.length;
        a.set(e.b.offset, i, op.value);
        e.data[i] = op.value;
      }
    }
  }
  return { reg, a, blocks };
}

describe('Arena properties', () => {
  it('push/release/set sequences keep A1–A3, never overlap, and preserve contents', () => {
    fc.assert(
      fc.property(aops, fc.integer({ min: 0, max: 128 }), (list, cap) => {
        const { a, blocks } = runArena(list, cap);
        expect(a.checkInvariants()).toEqual([]);
        expect(a.blocks).toBe(blocks.length);
        const sorted = [...blocks].sort((x, y) => x.b.offset - y.b.offset);
        for (let k = 1; k < sorted.length; k++) {
          const prev = sorted[k - 1]?.b as ArenaBlock;
          expect(prev.offset + prev.length).toBeLessThanOrEqual(sorted[k]?.b.offset ?? 0);
        }
        for (const { b, data } of blocks) {
          const s = a.view().read(b.offset, b.length);
          expect(Array.from({ length: s.length }, (_, i) => s.get(i))).toEqual(data);
        }
      }),
    );
  });

  it('arena hash is independent of initial capacity', () => {
    fc.assert(
      fc.property(aops, fc.integer({ min: 0, max: 64 }), fc.integer({ min: 65, max: 1024 }), (list, c1, c2) => {
        expect(hashState(runArena(list, c1).reg).global).toBe(hashState(runArena(list, c2).reg).global);
      }),
    );
  });
});
