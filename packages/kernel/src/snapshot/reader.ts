/**
 * CSSNAP reader. Snapshot files are untrusted input (ARCHITECTURE §11): `readSnapshot` validates
 * magic, format version, flags, every length against the bytes actually present and the configured
 * limits, every CRC, chunk order and codecs *before* anything is allocated from a size read out of
 * the file, and it never throws: every problem is a `SnapshotError` result.
 */
import { err, ok, type Result } from '../result.js';
import { ByteReader } from './bytes.js';
import { inflateRaw } from './codec.js';
import { crc32Update } from './crc32.js';
import {
  CHUNK_HEADER_BYTES,
  CODEC_IDS,
  DEFAULT_MAX_CHUNK_BYTES,
  DEFAULT_MAX_TOTAL_BYTES,
  FIXED_HEADER_BYTES,
  FORMAT_VERSION,
  MAGIC,
  MAX_HEADER_BYTES,
  SnapshotFault,
  toSnapshotError,
  type ChunkId,
  type DataPackRef,
  type SnapshotError,
  type SnapshotHeader,
} from './format.js';
import { decodeCanonicalJson } from './json.js';

export interface SnapshotChunk {
  readonly schemaVersion: number;
  /** Decoded bytes (decompressed; a private copy). */
  readonly bytes: Uint8Array;
}

export interface SnapshotReader {
  readonly formatVersion: number;
  readonly header: SnapshotHeader;
  /** Chunk ids in file order (ascending). */
  readonly chunkIds: readonly ChunkId[];
  chunk(id: ChunkId): SnapshotChunk | undefined;
}

export interface ReadOptions {
  /** Largest decoded chunk accepted (default 256 MiB). */
  readonly maxChunkBytes?: number;
  /** Largest sum of decoded chunk sizes accepted (default 1 GiB). */
  readonly maxTotalBytes?: number;
}

interface Pending {
  readonly id: number;
  readonly version: number;
  readonly codec: number;
  readonly rawLength: number;
  readonly stored: Uint8Array;
}

/** Parses and validates a CSSNAP file. Never throws. */
export async function readSnapshot(bytes: Uint8Array, opts: ReadOptions = {}): Promise<Result<SnapshotReader, SnapshotError>> {
  try {
    if (!(bytes instanceof Uint8Array)) throw new SnapshotFault('malformed', 'snapshot must be a Uint8Array');
    const maxChunk = limit(opts.maxChunkBytes, DEFAULT_MAX_CHUNK_BYTES, 'maxChunkBytes');
    const maxTotal = limit(opts.maxTotalBytes, DEFAULT_MAX_TOTAL_BYTES, 'maxTotalBytes');
    const pending = parseContainer(bytes, maxChunk, maxTotal);
    const chunks: { id: number; chunk: SnapshotChunk }[] = [];
    for (const p of pending.chunks) {
      let decoded: Uint8Array;
      try {
        decoded = p.codec === CODEC_IDS.deflate ? await inflateRaw(p.stored, p.rawLength) : p.stored.slice();
      } catch (e) {
        return err(toSnapshotError(e, p.id));
      }
      chunks.push({ id: p.id, chunk: Object.freeze({ schemaVersion: p.version, bytes: decoded }) });
    }
    return ok(makeReader(pending.header, chunks));
  } catch (e) {
    return err(toSnapshotError(e));
  }
}

function limit(v: number | undefined, d: number, name: string): number {
  if (v === undefined) return d;
  if (!(Number.isSafeInteger(v) && v >= 0)) throw new SnapshotFault('malformed', `${name} must be a non-negative safe integer`);
  return v;
}

function parseContainer(bytes: Uint8Array, maxChunk: number, maxTotal: number): { header: SnapshotHeader; chunks: Pending[] } {
  for (let i = 0; i < MAGIC.length; i++) {
    if (i >= bytes.length) throw new SnapshotFault('truncated', 'file ends inside the magic');
    if (bytes[i] !== MAGIC[i]) throw new SnapshotFault('bad-magic', 'not a CSSNAP file (magic "CSS3" missing)');
  }
  const r = new ByteReader(bytes, 'snapshot');
  r.bytes(MAGIC.length);
  const version = r.u16();
  if (version !== FORMAT_VERSION) throw new SnapshotFault('unsupported-version', `format version ${version} (this build reads ${FORMAT_VERSION})`);
  const flags = r.u16();
  const headerLength = r.u32();
  const chunkCount = r.u32();
  const headerCrc = r.u32();
  if (headerLength > MAX_HEADER_BYTES) throw new SnapshotFault('too-large', `header of ${headerLength} bytes (limit ${MAX_HEADER_BYTES})`);
  const headerBytes = r.bytes(headerLength);
  if (crc32Update(crc32Update(0, bytes.subarray(0, FIXED_HEADER_BYTES - 4)), headerBytes) !== headerCrc) {
    throw new SnapshotFault('corrupt', 'header CRC mismatch');
  }
  if (flags !== 0) throw new SnapshotFault('unsupported-version', `unknown flags 0x${flags.toString(16)}`);
  const header = parseHeader(headerBytes);
  if (chunkCount > r.remaining / CHUNK_HEADER_BYTES) throw new SnapshotFault('truncated', `${chunkCount} chunks cannot fit in ${r.remaining} bytes`);
  const chunks: Pending[] = [];
  let total = 0;
  let lastId = -1;
  for (let k = 0; k < chunkCount; k++) {
    const start = r.position;
    const id = r.u32();
    const v = r.u16();
    const codec = r.u8();
    const reserved = r.u8();
    const storedLength = r.u32();
    const rawLength = r.u32();
    const crc = r.u32();
    const stored = r.bytes(storedLength);
    if (crc32Update(crc32Update(0, bytes.subarray(start, start + CHUNK_HEADER_BYTES - 4)), stored) !== crc) {
      throw new SnapshotFault('corrupt', `chunk ${id}: CRC mismatch`, id);
    }
    if (reserved !== 0) throw new SnapshotFault('unsupported-version', `chunk ${id}: reserved byte ${reserved}`, id);
    if (codec !== CODEC_IDS.none && codec !== CODEC_IDS.deflate) throw new SnapshotFault('unsupported-version', `chunk ${id}: unknown codec ${codec}`, id);
    if (id <= lastId) throw new SnapshotFault('malformed', `chunk ${id} is out of order or duplicated`, id);
    lastId = id;
    if (codec === CODEC_IDS.none && rawLength !== storedLength) throw new SnapshotFault('malformed', `chunk ${id}: raw length ${rawLength} != stored ${storedLength}`, id);
    if (rawLength > maxChunk) throw new SnapshotFault('too-large', `chunk ${id}: ${rawLength} bytes (limit ${maxChunk})`, id);
    total += rawLength;
    if (total > maxTotal) throw new SnapshotFault('too-large', `chunks decode to more than ${maxTotal} bytes`, id);
    chunks.push({ id, version: v, codec, rawLength, stored });
  }
  if (r.remaining !== 0) throw new SnapshotFault('malformed', `${r.remaining} bytes after the last chunk`);
  return { header, chunks };
}

function parseHeader(bytes: Uint8Array): SnapshotHeader {
  const v = decodeCanonicalJson(bytes, 'header');
  const bad = (m: string): never => {
    throw new SnapshotFault('malformed', `header: ${m}`);
  };
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('not an object');
  const o = v as Readonly<Record<string, unknown>>;
  const keys = Object.keys(o).join(',');
  if (keys !== 'config,dataPacks,microSteps,now,seed,stateHash,worldHash') bad(`unexpected fields (${keys})`);
  const u32 = (k: string): number => {
    const x = o[k];
    return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 0xffff_ffff ? x : bad(`${k} must be a u32`);
  };
  const safe = (k: string): number => {
    const x = o[k];
    return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 ? x : bad(`${k} must be a non-negative safe integer`);
  };
  const packs = o['dataPacks'];
  if (!Array.isArray(packs)) return bad('dataPacks must be an array');
  const dataPacks: DataPackRef[] = (packs as unknown[]).map((p, i) => {
    if (typeof p !== 'object' || p === null || Array.isArray(p)) return bad(`dataPacks[${i}] must be an object`);
    const e = p as Readonly<Record<string, unknown>>;
    const id = e['id'];
    const hash = e['hash'];
    if (Object.keys(e).join(',') !== 'hash,id') bad(`dataPacks[${i}] must have exactly hash and id`);
    if (typeof id !== 'string' || id.length === 0) bad(`dataPacks[${i}].id must be a non-empty string`);
    if (!(typeof hash === 'number' && Number.isInteger(hash) && hash >= 0 && hash <= 0xffff_ffff)) bad(`dataPacks[${i}].hash must be a u32`);
    return Object.freeze({ id: id as string, hash: hash as number });
  });
  return Object.freeze({
    config: o['config'] as SnapshotHeader['config'],
    dataPacks: Object.freeze(dataPacks),
    microSteps: safe('microSteps'),
    now: safe('now'),
    seed: u32('seed'),
    stateHash: u32('stateHash'),
    worldHash: u32('worldHash'),
  });
}

function makeReader(header: SnapshotHeader, chunks: readonly { id: number; chunk: SnapshotChunk }[]): SnapshotReader {
  const ids = Object.freeze(chunks.map((c) => c.id));
  return Object.freeze({
    formatVersion: FORMAT_VERSION,
    header,
    chunkIds: ids,
    chunk(id: ChunkId): SnapshotChunk | undefined {
      // Ids are ascending: binary search (no Map in kernel code outside collections).
      let lo = 0;
      let hi = chunks.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const c = chunks[mid] as { id: number; chunk: SnapshotChunk };
        if (c.id === id) return c.chunk;
        if (c.id < id) lo = mid + 1;
        else hi = mid;
      }
      return undefined;
    },
  });
}
