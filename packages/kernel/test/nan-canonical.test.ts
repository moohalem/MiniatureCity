/**
 * Canonical NaN in every byte encoding of f64 state (post-merge audit O2; Phase 1 plan PR 0).
 * Every NaN bit pattern (either sign, quiet or signalling, any payload) must hash and snapshot
 * exactly like the canonical NaN `0x7ff8000000000000`, while every non-NaN value (including `-0`,
 * subnormals and ±Infinity) keeps its exact bits. Live state is never rewritten by hashing or
 * capture; restore installs canonical NaNs.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CANONICAL_NAN_BITS,
  canonicalF64Bytes,
  canonicalizeNaNs,
  captureSnapshot,
  CommandQueue,
  createScheduler,
  createSnapshotWriter,
  defineSchema,
  f64leBytes,
  hashState,
  hashStoreSegments,
  KernelError,
  MessageBus,
  readSnapshot,
  restoreSnapshot,
  setCanonicalFloat64,
  SimClock,
  StoreRegistry,
  xxhash32,
  xxhash32F64,
  type SnapshotMeta,
} from '../src/index.js';

const RUNS = Number(process.env['FC_NUM_RUNS'] ?? '1000');
const PROP_TIMEOUT = Math.max(5_000, RUNS * 0.3);

/** 64-bit patterns as [hi, lo] u32 words. */
type Bits = readonly [hi: number, lo: number];
const CANONICAL: Bits = [0x7ff8_0000, 0];
/** NaN patterns other than the canonical one: x86 default, signalling, payloads, negative sign. */
const OTHER_NANS: readonly Bits[] = [
  [0xfff8_0000, 0], // x86-64 default NaN (negative, quiet)
  [0x7ff0_0000, 1], // signalling, smallest payload
  [0xfff0_0000, 1], // negative signalling
  [0x7ff4_0000, 0], // signalling, high payload bit
  [0x7ff8_0000, 1], // quiet with payload
  [0x7fff_ffff, 0xffff_ffff], // all mantissa bits
  [0xffff_ffff, 0xffff_ffff], // all bits
  [0x7ff8_dead, 0xbeef_0001], // arbitrary payload
];
/** Non-NaN values whose bits must survive exactly. */
const EXACT: readonly Bits[] = [
  [0, 0], // +0
  [0x8000_0000, 0], // -0
  [0x7ff0_0000, 0], // +Infinity
  [0xfff0_0000, 0], // -Infinity
  [0, 1], // smallest subnormal
  [0x8000_0000, 1], // negative subnormal
  [0x000f_ffff, 0xffff_ffff], // largest subnormal
  [0x7fef_ffff, 0xffff_ffff], // largest finite
  [0x3ff0_0000, 0], // 1
  [0xbff8_0000, 0], // -1.5
];

const toBigInt = ([hi, lo]: Bits): bigint => (BigInt(hi) << 32n) | BigInt(lo);
const isNaNBits = ([hi, lo]: Bits): boolean => (hi & 0x7ff0_0000) === 0x7ff0_0000 && ((hi & 0x000f_ffff) !== 0 || lo !== 0);

/** Writes the raw pattern into `col[i]` through its u32 words (never through a number). */
function poke(col: Float64Array, i: number, [hi, lo]: Bits): void {
  const w = new Uint32Array(col.buffer, col.byteOffset, col.length * 2);
  w[2 * i] = lo;
  w[2 * i + 1] = hi;
}
/** The raw pattern of `col[i]`. */
function peek(col: Float64Array, i: number): Bits {
  const w = new Uint32Array(col.buffer, col.byteOffset, col.length * 2);
  return [w[2 * i + 1] as number, w[2 * i] as number];
}
/** The raw pattern of the 8 little-endian bytes at `bytes[8 i]`. */
function bitsAt(bytes: Uint8Array, i: number): Bits {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return [v.getUint32(8 * i + 4, true), v.getUint32(8 * i, true)];
}
/** A JS number whose stored bits were `bits` (a NaN number when `bits` is a NaN pattern). */
function numberFrom(bits: Bits): number {
  const f = new Float64Array(1);
  poke(f, 0, bits);
  return f[0] as number;
}

const META: SnapshotMeta = { config: null, dataPacks: [], worldHash: 0, seed: 7, stateHash: 0 };
const SCHEMA = defineSchema({ name: 'probe', version: 1, columns: { x: 'f64', n: 'u32' } });

/** Minimal kernel targets: one table with an f64 column (3 live rows) and an f64 arena. */
function build() {
  const clock = new SimClock();
  const registry = new StoreRegistry();
  const tok = registry.registerDomain('toy', 1);
  const table = registry.createTable(tok, SCHEMA);
  const arena = registry.createArena(tok, 'samples', 'f64');
  registry.seal();
  for (let i = 0; i < 3; i++) table.alloc();
  table.col('n')[0] = 42;
  table.col('x')[0] = 1.25;
  table.col('x')[2] = -0;
  arena.push([2.5, 0, -0]);
  const scheduler = createScheduler(clock);
  const bus = new MessageBus<{ m: { x: number } }>(clock);
  bus.register('m', 'toy');
  bus.seal();
  const commands = new CommandQueue({ kinds: ['go'] });
  return { clock, registry, scheduler, bus, commands, table, arena };
}
type Kernel = ReturnType<typeof build>;

/** A kernel whose table row 1 and arena element 1 hold the raw pattern `bits`. */
function withBits(bits: Bits): Kernel {
  const k = build();
  poke(k.table.col('x'), 1, bits);
  poke(k.arena.data as Float64Array, 1, bits);
  return k;
}

describe('canonical NaN helpers', () => {
  it('canonicalF64Bytes writes every NaN as 0x7ff8000000000000 and keeps other bits', () => {
    const all = [CANONICAL, ...OTHER_NANS, ...EXACT];
    const col = new Float64Array(all.length + 2); // spare capacity beyond `count`
    all.forEach((b, i) => poke(col, i, b));
    const before = new Uint8Array(col.buffer).slice();
    const out = canonicalF64Bytes(col, all.length);
    expect(out.length).toBe(all.length * 8);
    all.forEach((b, i) => expect(bitsAt(out, i)).toEqual(isNaNBits(b) ? CANONICAL : b));
    expect(new Uint8Array(col.buffer)).toEqual(before); // the column is never modified
    expect(out.buffer).not.toBe(col.buffer); // a copy, because the column held non-canonical NaNs
  });

  it('returns a view of the column (no copy) when it holds no non-canonical NaN', () => {
    const col = new Float64Array(EXACT.length + 1);
    EXACT.forEach((b, i) => poke(col, i, b));
    poke(col, EXACT.length, CANONICAL);
    const out = canonicalF64Bytes(col, col.length);
    expect(out.buffer).toBe(col.buffer);
    expect(out.byteOffset).toBe(col.byteOffset);
    // Only the requested range is inspected: a non-canonical NaN past `count` is not copied.
    poke(col, EXACT.length, OTHER_NANS[0] as Bits);
    expect(canonicalF64Bytes(col, EXACT.length).buffer).toBe(col.buffer);
  });

  it('canonicalizeNaNs rewrites NaNs in place and counts only the changed ones', () => {
    const all = [CANONICAL, ...OTHER_NANS, ...EXACT];
    const col = new Float64Array(all.length);
    all.forEach((b, i) => poke(col, i, b));
    expect(canonicalizeNaNs(col)).toBe(OTHER_NANS.length);
    all.forEach((b, i) => expect(peek(col, i)).toEqual(isNaNBits(b) ? CANONICAL : b));
    expect(canonicalizeNaNs(col)).toBe(0);
    const part = new Float64Array(2);
    poke(part, 0, OTHER_NANS[0] as Bits);
    poke(part, 1, OTHER_NANS[1] as Bits);
    expect(canonicalizeNaNs(part, 1)).toBe(1);
    expect([peek(part, 0), peek(part, 1)]).toEqual([CANONICAL, OTHER_NANS[1]]);
  });

  it('rejects ranges outside the column', () => {
    const col = new Float64Array(4);
    for (const n of [-1, 5, 1.5, Number.NaN]) {
      expect(() => canonicalF64Bytes(col, n)).toThrow(KernelError);
      expect(() => canonicalizeNaNs(col, n)).toThrow(KernelError);
    }
  });

  it('works on a column that starts at a non-zero byte offset', () => {
    const buf = new ArrayBuffer(8 * 6);
    const col = new Float64Array(buf, 16, 3);
    poke(col, 0, OTHER_NANS[3] as Bits);
    poke(col, 1, EXACT[1] as Bits);
    const out = canonicalF64Bytes(col, 3);
    expect([bitsAt(out, 0), bitsAt(out, 1), bitsAt(out, 2)]).toEqual([CANONICAL, EXACT[1], [0, 0]]);
  });

  it('setCanonicalFloat64 and f64leBytes write any NaN number canonically and other numbers exactly', () => {
    const nanNumbers = [Number.NaN, 0 / 0, Infinity - Infinity, ...OTHER_NANS.map(numberFrom)];
    const enc = f64leBytes(nanNumbers);
    nanNumbers.forEach((_, i) => expect(bitsAt(enc, i)).toEqual(CANONICAL));
    const exact = f64leBytes(EXACT.map(numberFrom));
    EXACT.forEach((b, i) => expect(bitsAt(exact, i)).toEqual(b));
    const view = new DataView(new ArrayBuffer(24));
    setCanonicalFloat64(view, 4, numberFrom(OTHER_NANS[0] as Bits)); // unaligned offset
    expect([view.getUint32(4, true), view.getUint32(8, true)]).toEqual([0, 0x7ff8_0000]);
    setCanonicalFloat64(view, 12, -0);
    expect([view.getUint32(12, true), view.getUint32(16, true)]).toEqual([0, 0x8000_0000]);
    expect(CANONICAL_NAN_BITS).toBe(toBigInt(CANONICAL));
  });

  it('property: any 64-bit pattern maps to itself, or to the canonical NaN when it is a NaN', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 0xffff_ffff }), fc.integer({ min: 0, max: 0xffff_ffff })), { maxLength: 16 }), (words) => {
        // Bias towards NaNs: force the exponent bits on half of the elements.
        const bits = words.map(([hi, lo], i): Bits => [i % 2 === 0 ? (hi | 0x7ff0_0000) >>> 0 : hi, lo]);
        const col = new Float64Array(bits.length);
        bits.forEach((b, i) => poke(col, i, b));
        const out = canonicalF64Bytes(col, bits.length);
        bits.forEach((b, i) => expect(bitsAt(out, i)).toEqual(isNaNBits(b) ? CANONICAL : b));
        const enc = f64leBytes(bits.map(numberFrom));
        bits.forEach((b, i) => expect(bitsAt(enc, i)).toEqual(isNaNBits(b) ? CANONICAL : b));
      }),
      { numRuns: RUNS },
    );
  }, PROP_TIMEOUT);
});

describe('xxhash32F64: fused canonical hashing', () => {
  it('equals xxhash32 over the canonical bytes for every length 0..40 and several seeds', () => {
    const all = [CANONICAL, ...OTHER_NANS, ...EXACT];
    const col = new Float64Array(48);
    for (let i = 0; i < col.length; i++) poke(col, i, all[(i * 7) % all.length] as Bits);
    const before = new Uint8Array(col.buffer).slice();
    for (const seed of [0, 1, 0x9e37_79b1, 0xffff_ffff]) {
      for (let n = 0; n <= 40; n++) expect(xxhash32F64(col, n, seed)).toBe(xxhash32(canonicalF64Bytes(col, n), seed));
    }
    expect(new Uint8Array(col.buffer)).toEqual(before); // never modifies the column
  });

  it('works at a non-zero byte offset and rejects ranges outside the column', () => {
    const col = new Float64Array(new ArrayBuffer(8 * 9), 16, 7);
    for (let i = 0; i < 7; i++) poke(col, i, (i % 2 === 0 ? OTHER_NANS[i % OTHER_NANS.length] : EXACT[i % EXACT.length]) as Bits);
    for (let n = 0; n <= 7; n++) expect(xxhash32F64(col, n)).toBe(xxhash32(canonicalF64Bytes(col, n)));
    for (const n of [-1, 8, 1.5, Number.NaN]) expect(() => xxhash32F64(col, n)).toThrow(KernelError);
  });

  it('property: equals xxhash32 over the canonical bytes for random bit patterns', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: 0, max: 0xffff_ffff }), fc.integer({ min: 0, max: 0xffff_ffff }), fc.boolean()), { maxLength: 37 }),
        fc.integer({ min: 0, max: 0xffff_ffff }),
        (els, seed) => {
          const col = new Float64Array(els.length);
          els.forEach(([hi, lo, nan], i) => poke(col, i, [nan ? (hi | 0x7ff0_0000) >>> 0 : hi, lo]));
          expect(xxhash32F64(col, els.length, seed)).toBe(xxhash32(canonicalF64Bytes(col, els.length), seed));
        },
      ),
      { numRuns: RUNS },
    );
  }, PROP_TIMEOUT);

  it('hashStoreSegments (fused path) equals hashing forEachSegment bytes (canonical copy path)', () => {
    for (const b of [CANONICAL, ...OTHER_NANS, ...EXACT]) {
      const k = withBits(b);
      for (const s of k.registry.stores()) {
        const fused: number[] = [];
        hashStoreSegments(s.store, fused);
        const viaBytes: number[] = [];
        s.store.forEachSegment((_, bytes) => viaBytes.push(xxhash32(bytes)));
        expect(fused).toEqual(viaBytes);
      }
    }
  });
});

describe('state hashing with canonical NaN', () => {
  it('every NaN pattern in an f64 column or arena hashes identically', () => {
    const ref = hashState(withBits(CANONICAL).registry);
    for (const b of OTHER_NANS) {
      const h = hashState(withBits(b).registry);
      expect(h.global).toBe(ref.global);
      expect(h.perDomain.get('toy')).toBe(ref.perDomain.get('toy'));
    }
  });

  it('hashing leaves the live column and arena untouched', () => {
    const k = withBits(OTHER_NANS[0] as Bits);
    hashState(k.registry);
    expect(peek(k.table.col('x'), 1)).toEqual(OTHER_NANS[0]);
    expect(peek(k.arena.data as Float64Array, 1)).toEqual(OTHER_NANS[0]);
  });

  it('non-NaN values still hash by their exact bits (-0 differs from +0, subnormals differ)', () => {
    const hashes = EXACT.map((b) => hashState(withBits(b).registry).global);
    expect(new Set(hashes).size).toBe(EXACT.length);
    expect(hashes).not.toContain(hashState(withBits(CANONICAL).registry).global);
  });

  it('property: a random pattern hashes like its canonical form', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffff_ffff }), fc.integer({ min: 0, max: 0xffff_ffff }), fc.boolean(), (hi, lo, forceNaN) => {
        const b: Bits = [forceNaN ? (hi | 0x7ff0_0000) >>> 0 : hi, lo];
        const expected: Bits = isNaNBits(b) ? CANONICAL : b;
        expect(hashState(withBits(b).registry).global).toBe(hashState(withBits(expected).registry).global);
      }),
      { numRuns: Math.max(50, Math.floor(RUNS / 10)) },
    );
  }, PROP_TIMEOUT);
});

describe('snapshots with canonical NaN', () => {
  it('every NaN pattern encodes to the same snapshot bytes', async () => {
    const ref = await captureSnapshot(withBits(CANONICAL), META);
    for (const b of OTHER_NANS) expect(await captureSnapshot(withBits(b), META)).toEqual(ref);
  });

  it('capture leaves live state untouched', async () => {
    const k = withBits(OTHER_NANS[1] as Bits);
    await captureSnapshot(k, META);
    expect(peek(k.table.col('x'), 1)).toEqual(OTHER_NANS[1]);
    expect(peek(k.arena.data as Float64Array, 1)).toEqual(OTHER_NANS[1]);
  });

  it('round trip: restore installs the canonical NaN and keeps every other value bit for bit', async () => {
    for (const b of [CANONICAL, ...OTHER_NANS]) {
      const src = withBits(b);
      const bytes = await captureSnapshot(src, META);
      const dst = build();
      const r = await restoreSnapshot(bytes, dst);
      expect(r.ok).toBe(true);
      expect(peek(dst.table.col('x'), 1)).toEqual(CANONICAL);
      expect(peek(dst.arena.data as Float64Array, 1)).toEqual(CANONICAL);
      expect(peek(dst.table.col('x'), 0)).toEqual([0x3ff4_0000, 0]); // 1.25
      expect(peek(dst.table.col('x'), 2)).toEqual([0x8000_0000, 0]); // -0 kept
      expect(peek(dst.arena.data as Float64Array, 2)).toEqual([0x8000_0000, 0]); // -0 kept
      expect(dst.table.col('n')[0]).toBe(42);
      expect(await captureSnapshot(dst, META)).toEqual(bytes);
      expect(hashState(dst.registry).global).toBe(hashState(src.registry).global);
    }
  });

  it('round trip keeps every non-NaN value exactly', async () => {
    for (const b of EXACT) {
      const bytes = await captureSnapshot(withBits(b), META);
      const dst = build();
      expect((await restoreSnapshot(bytes, dst)).ok).toBe(true);
      expect(peek(dst.table.col('x'), 1)).toEqual(b);
      expect(peek(dst.arena.data as Float64Array, 1)).toEqual(b);
    }
  });

  it('a snapshot carrying a non-canonical NaN (written before canonicalization) restores canonically', async () => {
    const canonical = await captureSnapshot(withBits(CANONICAL), META);
    const parsed = await readSnapshot(canonical);
    if (!parsed.ok) throw new Error(parsed.error.message);
    // Re-encode with the store chunk's canonical NaNs replaced by the x86 default NaN, as an
    // older writer on x86-64 would have produced.
    const w = createSnapshotWriter();
    w.header(parsed.value.header);
    let replaced = 0;
    for (const id of parsed.value.chunkIds) {
      const ch = parsed.value.chunk(id);
      if (ch === undefined) continue;
      const b = ch.bytes.slice();
      for (let i = 0; i + 8 <= b.length; i++) {
        if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 0 && b[i + 3] === 0 && b[i + 4] === 0 && b[i + 5] === 0 && b[i + 6] === 0xf8 && b[i + 7] === 0x7f) {
          b[i + 7] = 0xff;
          replaced++;
        }
      }
      w.chunk(id, ch.schemaVersion, b);
    }
    expect(replaced).toBe(2); // one in the table column, one in the arena
    const legacy = await w.finish();
    expect(legacy).not.toEqual(canonical);
    const dst = build();
    const r = await restoreSnapshot(legacy, dst);
    expect(r.ok).toBe(true);
    expect(peek(dst.table.col('x'), 1)).toEqual(CANONICAL);
    expect(peek(dst.arena.data as Float64Array, 1)).toEqual(CANONICAL);
    expect(await captureSnapshot(dst, META)).toEqual(canonical);
  });
});
