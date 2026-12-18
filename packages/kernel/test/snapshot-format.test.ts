/**
 * CSSNAP container, CRC32, UTF-8, canonical JSON, codec and migrations (PHASE_0_PLAN T4.1,
 * §6.2 "Snapshot robustness"). Every malformed input must be a `SnapshotError` result: no throw,
 * no allocation sized from an unchecked length.
 */
import { describe, expect, it } from 'vitest';
import {
  crc32,
  crc32Update,
  createSnapshotWriter,
  deflateAvailable,
  FORMAT_VERSION,
  KernelError,
  MAX_HEADER_BYTES,
  readSnapshot,
  SnapshotMigrations,
  utf8Decode,
  utf8Encode,
  type SnapshotHeader,
} from '../src/index.js';

const HEADER: SnapshotHeader = {
  config: { b: [1, 2.5, 'x', null, true], a: { z: 1, y: 'é∑😀' } },
  dataPacks: [{ id: 'base', hash: 0xdead_beef }],
  worldHash: 0,
  now: 123_456,
  microSteps: 7,
  seed: 42,
  stateHash: 0x0102_0304,
};

async function file(chunks: [number, number, Uint8Array][], codec: 'none' | 'deflate' = 'none', header = HEADER): Promise<Uint8Array> {
  const w = createSnapshotWriter();
  w.header(header);
  for (const [id, v, b] of chunks) w.chunk(id, v, b);
  return w.finish(codec);
}

const CHUNKS: [number, number, Uint8Array][] = [
  [7, 1, Uint8Array.from({ length: 300 }, (_, i) => i % 7)],
  [3, 2, new Uint8Array(0)],
  [0x1_0001, 9, Uint8Array.of(1, 2, 3, 4, 5)],
];

/** Rewrites every CRC so that a mutated file is intact at the container level. */
function reseal(b: Uint8Array): Uint8Array {
  const out = b.slice();
  const v = new DataView(out.buffer);
  const hl = v.getUint32(8, true);
  v.setUint32(16, crc32Update(crc32Update(0, out.subarray(0, 16)), out.subarray(20, 20 + hl)), true);
  let p = 20 + hl;
  const n = v.getUint32(12, true);
  for (let k = 0; k < n && p + 20 <= out.length; k++) {
    const len = v.getUint32(p + 8, true);
    if (p + 20 + len > out.length) break;
    v.setUint32(p + 16, crc32Update(crc32Update(0, out.subarray(p, p + 16)), out.subarray(p + 20, p + 20 + len)), true);
    p += 20 + len;
  }
  return out;
}

async function code(b: Uint8Array, opts = {}): Promise<string> {
  const r = await readSnapshot(b, opts);
  return r.ok ? 'ok' : r.error.code;
}

describe('crc32', () => {
  it('matches the standard check values', () => {
    expect(crc32(utf8Encode('123456789'))).toBe(0xcbf4_3926);
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(utf8Encode('The quick brown fox jumps over the lazy dog'))).toBe(0x414f_a339);
    expect(crc32(new Uint8Array(32))).toBe(0x190a_55ad);
  });
  it('chains across parts', () => {
    const b = utf8Encode('hello, snapshot world');
    expect(crc32Update(crc32Update(0, b.subarray(0, 5)), b.subarray(5))).toBe(crc32(b));
  });
});

describe('utf8', () => {
  it('round-trips every kind of code point', () => {
    for (const s of ['', 'ascii', 'é', '∑', '😀', 'a😀b\u0000\u007f\u0080߿ࠀ￿', String.fromCodePoint(0x10ffff)]) {
      expect(utf8Decode(utf8Encode(s))).toBe(s);
    }
    expect([...utf8Encode('é😀')]).toEqual([0xc3, 0xa9, 0xf0, 0x9f, 0x98, 0x80]);
  });
  it('rejects lone surrogates and malformed bytes', () => {
    expect(() => utf8Encode('\ud800')).toThrow();
    expect(() => utf8Encode('a\udc00')).toThrow();
    for (const bad of [[0x80], [0xc0, 0x80], [0xc3], [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xf8], [0xe2, 0x82]]) {
      expect(() => utf8Decode(Uint8Array.from(bad))).toThrow();
    }
  });
});

describe('writer and reader', () => {
  it('round-trips header and chunks', async () => {
    const r = await readSnapshot(await file(CHUNKS));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.formatVersion).toBe(FORMAT_VERSION);
    expect(r.value.header).toEqual(HEADER);
    expect(r.value.chunkIds).toEqual([3, 7, 0x1_0001]);
    for (const [id, v, b] of CHUNKS) expect(r.value.chunk(id)).toEqual({ schemaVersion: v, bytes: b });
    expect(r.value.chunk(4)).toBeUndefined();
  });

  it('is canonical: chunk insertion order and header key order do not matter', async () => {
    const a = await file(CHUNKS);
    const b = await file([...CHUNKS].reverse(), 'none', { ...HEADER, config: { a: { y: 'é∑😀', z: 1 }, b: [1, 2.5, 'x', null, true] } });
    expect(b).toEqual(a);
    expect([...a.subarray(0, 4)]).toEqual([0x43, 0x53, 0x53, 0x33]);
  });

  it('copies chunk bytes when added and when read', async () => {
    const src = Uint8Array.of(9, 9, 9);
    const w = createSnapshotWriter();
    w.header(HEADER);
    w.chunk(1, 1, src);
    src[0] = 0;
    const bytes = await w.finish();
    const r = await readSnapshot(bytes);
    expect(r.ok && [...(r.value.chunk(1)?.bytes ?? [])]).toEqual([9, 9, 9]);
    bytes.fill(0);
    expect(r.ok && [...(r.value.chunk(1)?.bytes ?? [])]).toEqual([9, 9, 9]);
  });

  it.runIf(deflateAvailable())('deflate round-trips and only compresses when smaller', async () => {
    const z = await file(CHUNKS, 'deflate');
    const n = await file(CHUNKS, 'none');
    expect(z.length).toBeLessThan(n.length);
    const r = await readSnapshot(z);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const [id, v, b] of CHUNKS) expect(r.value.chunk(id)).toEqual({ schemaVersion: v, bytes: b });
    // Incompressible tiny chunk stays stored as-is (codec byte 0).
    const tiny = await file([[1, 1, Uint8Array.of(1, 2, 3)]], 'deflate');
    const hl = new DataView(tiny.buffer).getUint32(8, true);
    expect(tiny[20 + hl + 6]).toBe(0);
  });

  it('refuses programming errors on the writing side', async () => {
    const w = createSnapshotWriter();
    expect(() => w.chunk(-1, 0, new Uint8Array(0))).toThrow(KernelError);
    expect(() => w.chunk(1, 0x1_0000, new Uint8Array(0))).toThrow(KernelError);
    w.chunk(1, 0, new Uint8Array(0));
    expect(() => w.chunk(1, 0, new Uint8Array(0))).toThrow(KernelError);
    await expect(w.finish()).rejects.toThrow(KernelError); // no header
    const h = createSnapshotWriter();
    expect(() => h.header({ ...HEADER, now: -1 })).toThrow(KernelError);
    expect(() => h.header({ ...HEADER, seed: 2 ** 32 })).toThrow(KernelError);
    expect(() => h.header({ ...HEADER, config: { x: Number.NaN } })).toThrow(KernelError);
    expect(() => h.header({ ...HEADER, config: { x: -0 } })).toThrow(KernelError);
    expect(() => h.header({ ...HEADER, config: new Date(0) as never })).toThrow(KernelError);
    expect(() => h.header({ ...HEADER, dataPacks: [{ id: '', hash: 1 }] })).toThrow(KernelError);
    h.header(HEADER);
    expect(() => h.header(HEADER)).toThrow(KernelError);
    await h.finish();
    await expect(h.finish()).rejects.toThrow(KernelError);
  });
});

describe('reader rejects malformed input without throwing', () => {
  it('every single-bit flip anywhere in the file is detected', async () => {
    const b = await file(CHUNKS);
    for (let i = 0; i < b.length; i++) {
      for (let bit = 0; bit < 8; bit++) {
        const m = b.slice();
        m[i] = (m[i] ?? 0) ^ (1 << bit);
        const c = await code(m);
        expect(c, `byte ${i} bit ${bit}`).not.toBe('ok');
        expect(c).not.toBe('internal');
      }
    }
  });

  it('every truncation is detected', async () => {
    const b = await file(CHUNKS);
    for (let n = 0; n < b.length; n++) {
      const c = await code(b.subarray(0, n));
      expect(c, `length ${n}`).not.toBe('ok');
      expect(['truncated', 'bad-magic', 'corrupt']).toContain(c);
    }
  });

  it('classifies container errors', async () => {
    const b = await file(CHUNKS);
    const v = (m: Uint8Array) => new DataView(m.buffer);
    expect(await code(Uint8Array.of(0x50, 0x4b, 3, 4))).toBe('bad-magic');
    expect(await code(new Uint8Array(0))).toBe('truncated');
    expect(await code('CSS3' as never)).toBe('malformed');
    let m = b.slice();
    v(m).setUint16(4, FORMAT_VERSION + 1, true);
    expect(await code(m)).toBe('unsupported-version');
    m = b.slice();
    v(m).setUint16(6, 1, true);
    expect(await code(reseal(m))).toBe('unsupported-version');
    m = b.slice();
    v(m).setUint32(8, MAX_HEADER_BYTES + 1, true);
    expect(await code(m)).toBe('too-large');
    m = b.slice();
    v(m).setUint32(12, 0xffff_ffff, true); // forged chunk count: rejected before any allocation
    expect(await code(reseal(m))).toBe('truncated');
    m = b.slice();
    v(m).setUint32(12, 2, true); // fewer chunks than present: trailing bytes
    expect(await code(reseal(m))).toBe('malformed');
    expect(await code(Uint8Array.from([...b, 0]))).toBe('malformed');
  });

  it('classifies chunk errors (after resealing CRCs)', async () => {
    const b = await file(CHUNKS);
    const hl = new DataView(b.buffer).getUint32(8, true);
    const first = 20 + hl; // chunk 3 (empty)
    const second = first + 20; // chunk 7 (300 bytes)
    const at = (off: number, f: (v: DataView) => void) => {
      const m = b.slice();
      f(new DataView(m.buffer, off));
      return reseal(m);
    };
    expect(await code(at(first, (v) => v.setUint8(6, 2)))).toBe('unsupported-version'); // codec
    expect(await code(at(first, (v) => v.setUint8(7, 1)))).toBe('unsupported-version'); // reserved
    expect(await code(at(second, (v) => v.setUint32(0, 3, true)))).toBe('malformed'); // duplicate id
    expect(await code(at(second, (v) => v.setUint32(0, 1, true)))).toBe('malformed'); // out of order
    expect(await code(at(second, (v) => v.setUint32(12, 299, true)))).toBe('malformed'); // raw != stored
    expect(await code(at(second, (v) => v.setUint32(8, 0x7fff_ffff, true)))).toBe('truncated'); // stored length
    expect(await code(b, { maxChunkBytes: 299 })).toBe('too-large');
    expect(await code(b, { maxTotalBytes: 304 })).toBe('too-large');
    expect(await code(b, { maxChunkBytes: 300, maxTotalBytes: 305 })).toBe('ok');
    const r = await readSnapshot(at(second, (v) => v.setUint8(6, 2)));
    expect(!r.ok && r.error.chunk).toBe(7);
  });

  it.runIf(deflateAvailable())('bounds decompression and rejects broken deflate streams', async () => {
    const big = new Uint8Array(100_000); // compresses to ~100 bytes
    const z = await file([[1, 1, big]], 'deflate');
    const hl = new DataView(z.buffer).getUint32(8, true);
    const p = 20 + hl;
    expect(z[p + 6]).toBe(1);
    const forge = (raw: number) => {
      const m = z.slice();
      new DataView(m.buffer).setUint32(p + 12, raw, true);
      return reseal(m);
    };
    expect(await code(forge(99_999))).toBe('malformed'); // output would exceed the declared length
    expect(await code(forge(100_001))).toBe('malformed'); // output shorter than declared
    expect(await code(forge(0xffff_ffff))).toBe('too-large');
    const garbage = z.slice();
    for (let i = p + 20; i < garbage.length; i++) garbage[i] = 0xff;
    expect(await code(reseal(garbage))).toBe('malformed');
    const cut = z.slice();
    const dv = new DataView(cut.buffer);
    const stored = dv.getUint32(p + 8, true);
    dv.setUint32(p + 8, stored - 3, true);
    expect(await code(reseal(cut.subarray(0, cut.length - 3)))).toBe('malformed'); // truncated stream
  });

  it('rejects headers that are not exactly canonical', async () => {
    const b = await file([]);
    const hl = new DataView(b.buffer).getUint32(8, true);
    const text = utf8Decode(b.subarray(20, 20 + hl));
    const withHeader = (t: string) => {
      const h = utf8Encode(t);
      const out = new Uint8Array(20 + h.length);
      out.set(b.subarray(0, 20));
      new DataView(out.buffer).setUint32(8, h.length, true);
      out.set(h, 20);
      return reseal(out);
    };
    expect(await code(withHeader(text))).toBe('ok');
    expect(await code(withHeader(` ${text}`))).toBe('malformed');
    expect(await code(withHeader(text.replace('"config"', '"config" ')))).toBe('malformed');
    expect(await code(withHeader(text.replace('{"config"', '{"seed":1,"config"')))).toBe('malformed');
    expect(await code(withHeader('{}'))).toBe('malformed');
    expect(await code(withHeader('[]'))).toBe('malformed');
    expect(await code(withHeader('nope'))).toBe('malformed');
    expect(await code(withHeader(text.replace('"now":123456', '"now":-1')))).toBe('malformed');
    expect(await code(withHeader(text.replace('"seed":42', '"seed":4294967296')))).toBe('malformed');
    expect(await code(withHeader(text.replace('"now":123456', '"now":1.5')))).toBe('malformed');
    expect(await code(withHeader(text.replace('"hash":3735928559,"id":"base"', '"id":"base"')))).toBe('malformed');
    expect(await code(withHeader(text.replace('"dataPacks":[', '"dataPacks":[1,')))).toBe('malformed');
    const badUtf8 = withHeader(text);
    badUtf8[25] = 0xff;
    expect(await code(reseal(badUtf8))).toBe('malformed');
  });
});

describe('migrations', () => {
  const toV2 = { chunk: 'toy.item', from: 1, to: 2, migrate: (b: Uint8Array) => Uint8Array.from([...b, 2]) };
  const toV3 = { chunk: 'toy.item', from: 2, to: 3, migrate: (b: Uint8Array) => Uint8Array.from([...b, 3]) };

  it('upgrades step by step', () => {
    const m = new SnapshotMigrations().add(toV2).add(toV3);
    expect([...m.upgrade('toy.item', 1, 3, Uint8Array.of(1))]).toEqual([1, 2, 3]);
    expect([...m.upgrade('toy.item', 2, 3, Uint8Array.of(1))]).toEqual([1, 3]);
    expect([...m.upgrade('toy.item', 3, 3, Uint8Array.of(1))]).toEqual([1]);
  });

  it('refuses newer, missing, overshooting and failing migrations', () => {
    const m = new SnapshotMigrations().add(toV3);
    const fault = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as { code?: string }).code;
      }
      return 'none';
    };
    expect(fault(() => m.upgrade('toy.item', 4, 3, new Uint8Array(0)))).toBe('incompatible');
    expect(fault(() => m.upgrade('toy.item', 1, 3, new Uint8Array(0)))).toBe('incompatible');
    expect(fault(() => new SnapshotMigrations().add({ chunk: 'x', from: 1, to: 5, migrate: (b) => b }).upgrade('x', 1, 3, new Uint8Array(0)))).toBe('incompatible');
    const boom = new SnapshotMigrations().add({ chunk: 'x', from: 1, to: 2, migrate: () => { throw new Error('boom'); } });
    expect(fault(() => boom.upgrade('x', 1, 2, new Uint8Array(0)))).toBe('malformed');
    const notBytes = new SnapshotMigrations().add({ chunk: 'x', from: 1, to: 2, migrate: () => [1] as never });
    expect(fault(() => notBytes.upgrade('x', 1, 2, new Uint8Array(0)))).toBe('malformed');
    expect(() => m.add(toV3)).toThrow(KernelError);
    expect(() => m.add({ ...toV2, to: 1 })).toThrow(KernelError);
    expect(() => m.add({ ...toV2, chunk: '' })).toThrow(KernelError);
  });
});
