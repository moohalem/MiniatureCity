import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  defineSchema,
  f64leBytes,
  hashState,
  KernelError,
  NULL_HANDLE,
  StoreRegistry,
  xxhash32,
  xxhash32Words,
  utf16leBytes,
  type Handle,
} from '../src/index.js';

const enc = new TextEncoder();
const FILE = fileURLToPath(new URL('./fixtures/xxhash32-vectors.json', import.meta.url));

/** Same generator as the fixture's `generator` field. */
function gen(n: number): Uint8Array {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Math.floor((i * 2654435761) / 8192) % 256;
  return b;
}

describe('xxhash32', () => {
  it('matches the published reference values', () => {
    // Values from the xxHash reference implementation's documentation and test suites.
    expect(xxhash32(new Uint8Array(0), 0)).toBe(0x02cc5d05);
    expect(xxhash32(enc.encode('a'), 0)).toBe(0x550d7456);
    expect(xxhash32(enc.encode('abc'), 0)).toBe(0x32d153ff);
    expect(xxhash32(enc.encode('Nobody inspects the spammish repetition'), 0)).toBe(0xe2293b2f);
  });

  it('matches libxxhash on 200 vectors covering every length class and edge seeds', () => {
    const { vectors } = JSON.parse(readFileSync(FILE, 'utf8')) as { vectors: [number, number, number][] };
    expect(vectors.length).toBe(200);
    for (const [len, seed, want] of vectors) expect([len, seed, xxhash32(gen(len), seed)]).toEqual([len, seed, want]);
  });

  it('hashes words through their little-endian bytes and respects subarray offsets', () => {
    const w = new Uint32Array([0x04030201, 0x08070605, 0xdeadbeef]);
    expect(xxhash32Words(w.subarray(0, 2))).toBe(xxhash32(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])));
    expect(xxhash32Words(w.subarray(1, 2), 7)).toBe(xxhash32(new Uint8Array([5, 6, 7, 8]), 7));
  });
});

const AGENT = defineSchema({ name: 'agent', version: 1, columns: { counter: 'u32', energy: 'f64' } } as const);
const PARCEL = defineSchema({ name: 'parcel', version: 1, columns: { owner: 'handle' } } as const);

function build(capacity: number) {
  const reg = new StoreRegistry();
  const a = reg.registerDomain('alpha', 10);
  const b = reg.registerDomain('beta', 20);
  const agents = reg.createTable(a, AGENT, { initialCapacity: capacity });
  const paths = reg.createArena(a, 'paths', 'u32', { initialCapacity: capacity });
  const parcels = reg.createTable(b, PARCEL, { initialCapacity: capacity });
  reg.seal();
  return { reg, agents, paths, parcels };
}

describe('hashState', () => {
  it('requires a sealed registry', () => {
    const reg = new StoreRegistry();
    reg.registerDomain('alpha', 0);
    expect(() => hashState(reg)).toThrow(KernelError);
  });

  it('is identical for equal logical state regardless of capacity slack and growth history', () => {
    const small = build(0);
    const big = build(5000);
    for (const s of [small, big]) {
      for (let i = 0; i < 100; i++) {
        const h = s.agents.alloc();
        s.agents.col('counter')[s.agents.index(h)] = i * 3;
        s.agents.col('energy')[s.agents.index(h)] = i / 7;
      }
      s.paths.push([1, 2, 3]);
      s.parcels.alloc();
    }
    expect(small.agents.capacity).not.toBe(big.agents.capacity);
    const hs = hashState(small.reg);
    const hb = hashState(big.reg);
    expect(hs.global).toBe(hb.global);
    expect([...hs.perDomain]).toEqual([...hb.perDomain]);
    expect([...hs.perDomain.keys()]).toEqual(['alpha', 'beta']);
  });

  it('changes when data, structure or extras change, and only for the domain that changed', () => {
    const s = build(16);
    const h = s.agents.alloc();
    const base = hashState(s.reg);
    s.agents.col('energy')[s.agents.index(h)] = 0.5;
    const afterWrite = hashState(s.reg);
    expect(afterWrite.global).not.toBe(base.global);
    expect(afterWrite.perDomain.get('alpha')).not.toBe(base.perDomain.get('alpha'));
    expect(afterWrite.perDomain.get('beta')).toBe(base.perDomain.get('beta'));

    // Structure: alloc then free leaves data zero but bumps the generation and the free list.
    const s2 = build(16);
    s2.agents.alloc();
    const before = hashState(s2.reg).global;
    s2.agents.free(s2.agents.alloc());
    expect(hashState(s2.reg).global).not.toBe(before);

    // -0 and +0 differ in bytes, so they hash differently: hashing is bitwise, not numeric.
    const z = build(16);
    const zh = z.agents.alloc();
    const pos = hashState(z.reg).global;
    z.agents.col('energy')[z.agents.index(zh)] = -0;
    expect(hashState(z.reg).global).not.toBe(pos);

    const extra = (v: number) => [{ name: 'clock', hash: () => v }];
    expect(hashState(s.reg, extra(1)).global).not.toBe(hashState(s.reg, extra(2)).global);
    expect(hashState(s.reg, extra(1)).perDomain.get('alpha')).toBe(hashState(s.reg, extra(2)).perDomain.get('alpha'));
  });

  it('depends on the free-list order, because it decides future handles', () => {
    const a = build(16);
    const b = build(16);
    for (const s of [a, b]) for (let i = 0; i < 3; i++) s.agents.alloc();
    const live = (s: ReturnType<typeof build>) => {
      const out: Handle<'agent'>[] = [];
      s.agents.forEachLive((_, h) => out.push(h));
      return out;
    };
    const [a0, a1] = live(a);
    const [b0, b1] = live(b);
    a.agents.free(a0 ?? NULL_HANDLE);
    a.agents.free(a1 ?? NULL_HANDLE);
    b.agents.free(b1 ?? NULL_HANDLE);
    b.agents.free(b0 ?? NULL_HANDLE);
    expect(a.agents.count).toBe(b.agents.count);
    expect(hashState(a.reg).global).not.toBe(hashState(b.reg).global);
  });

  it('is stable for a fixed scenario (golden)', () => {
    const s = build(64);
    for (let i = 0; i < 10; i++) {
      const h = s.agents.alloc();
      s.agents.col('counter')[s.agents.index(h)] = i;
    }
    s.paths.push([9, 8, 7]);
    const p = s.parcels.alloc();
    s.parcels.col('owner')[s.parcels.index(p)] = 0xffffffff;
    const h = hashState(s.reg, [{ name: 'clock', hash: () => 123 }]);
    expect({ global: h.global, perDomain: [...h.perDomain] }).toMatchInlineSnapshot(`
      {
        "global": 4132884446,
        "perDomain": [
          [
            "alpha",
            3614764235,
          ],
          [
            "beta",
            3248781304,
          ],
        ],
      }
    `);
  });
});

describe('explicit little-endian encodings (review on PR #6)', () => {
  it('utf16leBytes writes each code unit low byte first', () => {
    expect(Array.from(utf16leBytes('Aé中;'))).toEqual([0x41, 0x00, 0xe9, 0x00, 0x2d, 0x4e, 0x3b, 0x00]);
    expect(utf16leBytes('').length).toBe(0);
  });

  it('f64leBytes writes IEEE-754 binary64 little-endian', () => {
    expect(Array.from(f64leBytes([1, -0]))).toEqual([0, 0, 0, 0, 0, 0, 0xf0, 0x3f, 0, 0, 0, 0, 0, 0, 0, 0x80]);
  });
});
