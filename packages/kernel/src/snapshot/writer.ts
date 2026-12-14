/**
 * CSSNAP writer (layout in `format.ts`). Output is canonical: chunks are written in ascending id
 * order whatever order they were added in, the header is canonical JSON, and with codec `none`
 * equal inputs give byte-identical files. With codec `deflate`, a chunk is stored compressed only
 * when that is smaller; the compressed bytes depend on the host's deflate implementation.
 */
import { KernelError, requireRange } from '../errors.js';
import { ByteWriter } from './bytes.js';
import { deflateRaw } from './codec.js';
import { crc32Update } from './crc32.js';
import {
  CODEC_IDS,
  FORMAT_VERSION,
  MAGIC,
  MAX_HEADER_BYTES,
  type ChunkCodec,
  type ChunkId,
  type SnapshotHeader,
} from './format.js';
import { encodeCanonicalJson } from './json.js';

export interface SnapshotWriter {
  /** Sets the header (once). */
  header(h: SnapshotHeader): void;
  /** Adds a chunk; the bytes are copied, so later changes to them do not affect the snapshot. */
  chunk(id: ChunkId, schemaVersion: number, bytes: Uint8Array): void;
  /** Encodes the file. `codec` defaults to `none`. */
  finish(codec?: ChunkCodec): Promise<Uint8Array>;
}

/** The header as the JSON object that is written (keys are sorted when encoded). */
export function headerJson(h: SnapshotHeader): unknown {
  const u32 = (v: number, n: string) => requireRange(Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff, `header ${n} must be a u32: ${v}`);
  const safe = (v: number, n: string) => requireRange(Number.isSafeInteger(v) && v >= 0, `header ${n} must be a non-negative safe integer: ${v}`);
  u32(h.worldHash, 'worldHash');
  u32(h.seed, 'seed');
  u32(h.stateHash, 'stateHash');
  safe(h.now, 'now');
  safe(h.microSteps, 'microSteps');
  requireRange(Array.isArray(h.dataPacks), 'header dataPacks must be an array');
  const dataPacks = h.dataPacks.map((p, i) => {
    requireRange(typeof p.id === 'string' && p.id.length > 0, `header dataPacks[${i}].id must be a non-empty string`);
    u32(p.hash, `dataPacks[${i}].hash`);
    return { id: p.id, hash: p.hash };
  });
  return { config: h.config, dataPacks, microSteps: h.microSteps, now: h.now, seed: h.seed, stateHash: h.stateHash, worldHash: h.worldHash };
}

class Writer implements SnapshotWriter {
  #header: Uint8Array | undefined;
  readonly #chunks: { id: number; version: number; bytes: Uint8Array }[] = [];
  #finished = false;

  header(h: SnapshotHeader): void {
    this.#open();
    if (this.#header !== undefined) throw new KernelError('state', 'snapshot header already set');
    let bytes: Uint8Array;
    try {
      bytes = encodeCanonicalJson(headerJson(h));
    } catch (e) {
      if (e instanceof KernelError) throw e;
      throw new KernelError('range', `snapshot header: ${e instanceof Error ? e.message : String(e)}`);
    }
    requireRange(bytes.length <= MAX_HEADER_BYTES, `snapshot header is ${bytes.length} bytes (limit ${MAX_HEADER_BYTES})`);
    this.#header = bytes;
  }

  chunk(id: ChunkId, schemaVersion: number, bytes: Uint8Array): void {
    this.#open();
    requireRange(Number.isInteger(id) && id >= 0 && id <= 0xffff_ffff, `chunk id must be a u32: ${id}`);
    requireRange(Number.isInteger(schemaVersion) && schemaVersion >= 0 && schemaVersion <= 0xffff, `chunk schema version must be a u16: ${schemaVersion}`);
    requireRange(bytes instanceof Uint8Array && bytes.length <= 0xffff_ffff, 'chunk bytes must be a Uint8Array under 4 GiB');
    if (this.#chunks.some((c) => c.id === id)) throw new KernelError('state', `chunk ${id} already added`);
    this.#chunks.push({ id, version: schemaVersion, bytes: bytes.slice() });
  }

  async finish(codec: ChunkCodec = 'none'): Promise<Uint8Array> {
    this.#open();
    requireRange(codec === 'none' || codec === 'deflate', `unknown codec: ${String(codec)}`);
    const header = this.#header;
    if (header === undefined) throw new KernelError('state', 'snapshot header not set');
    this.#finished = true;
    const chunks = [...this.#chunks].sort((a, b) => a.id - b.id);
    const w = new ByteWriter();
    w.bytes(MAGIC);
    w.u16(FORMAT_VERSION);
    w.u16(0);
    w.u32(header.length);
    w.u32(chunks.length);
    const fixed = w.finish();
    w.u32(crc32Update(crc32Update(0, fixed), header));
    w.bytes(header);
    for (const c of chunks) {
      let stored = c.bytes;
      let codecId = CODEC_IDS.none;
      if (codec === 'deflate' && c.bytes.length > 0) {
        const z = await deflateRaw(c.bytes);
        if (z.length < c.bytes.length) {
          stored = z;
          codecId = CODEC_IDS.deflate;
        }
      }
      const d = new ByteWriter();
      d.u32(c.id);
      d.u16(c.version);
      d.u8(codecId);
      d.u8(0);
      d.u32(stored.length);
      d.u32(c.bytes.length);
      const desc = d.finish();
      w.bytes(desc);
      w.u32(crc32Update(crc32Update(0, desc), stored));
      w.bytes(stored);
    }
    return w.finish();
  }

  #open(): void {
    if (this.#finished) throw new KernelError('state', 'snapshot writer already finished');
  }
}

export function createSnapshotWriter(): SnapshotWriter {
  return new Writer();
}
