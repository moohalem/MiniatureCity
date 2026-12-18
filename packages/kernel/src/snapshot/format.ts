/**
 * The CSSNAP container (SIMULATION_DESIGN.md §8.1, ADR-023, PHASE_0_PLAN.md §4.6). Contract and
 * rationale: `packages/kernel/README.md`, "Snapshots". All integers are little-endian.
 *
 * ```
 * offset  size  field
 *  0       4    magic "CSS3"
 *  4       2    formatVersion (u16, FORMAT_VERSION)
 *  6       2    flags (u16, 0; any other value is refused)
 *  8       4    headerLength (u32, ≤ MAX_HEADER_BYTES)
 * 12       4    chunkCount (u32)
 * 16       4    headerCrc: CRC-32 of bytes [0, 16) followed by the header bytes
 * 20       …    header: canonical JSON (UTF-8), see `SnapshotHeader`
 * then chunkCount chunks, ids strictly ascending, each:
 *  +0      4    id (u32: domain.store, or a kernel chunk id)
 *  +4      2    schemaVersion (u16)
 *  +6      1    codec (0 none, 1 deflate-raw)
 *  +7      1    reserved (0)
 *  +8      4    storedLength (u32: bytes that follow)
 * +12      4    rawLength (u32: bytes after decoding; = storedLength for codec none)
 * +16      4    crc: CRC-32 of chunk bytes [+0, +16) followed by the stored bytes
 * +20      …    stored bytes
 * end of file directly after the last chunk.
 * ```
 *
 * Every byte of the file is covered by a CRC (the fixed header and header by `headerCrc`, each
 * chunk's descriptor and bytes by its `crc`), so any single-bit change is detected.
 */

import { KernelError } from '../errors.js';

export const MAGIC = Uint8Array.of(0x43, 0x53, 0x53, 0x33); // "CSS3"
/** Bumped on any change to the container or to a kernel chunk layout (SIMULATION §8.2). */
export const FORMAT_VERSION = 1;
export const FIXED_HEADER_BYTES = 20;
export const CHUNK_HEADER_BYTES = 20;
/** Header JSON limit. */
export const MAX_HEADER_BYTES = 1 << 20;
/** Default limit on one chunk's decoded size (ReadOptions.maxChunkBytes). */
export const DEFAULT_MAX_CHUNK_BYTES = 256 * (1 << 20);
/** Default limit on the sum of decoded chunk sizes (ReadOptions.maxTotalBytes). */
export const DEFAULT_MAX_TOTAL_BYTES = 1024 * (1 << 20);

export type ChunkCodec = 'none' | 'deflate';
export const CODEC_IDS: Readonly<Record<ChunkCodec, number>> = { none: 0, deflate: 1 };

/** A chunk id: `(domainId + 1) << 16 | storeId` for stores, `0x0000_00nn` for kernel chunks. */
export type ChunkId = number;

/** Kernel chunk ids (domain part 0). */
export const KERNEL_CHUNKS = Object.freeze({
  /** Store manifest: names, kinds, schema versions and columns of every store chunk. */
  manifest: 1,
  /** Scheduler arena, heap, far-queue buckets, recurring series. */
  sched: 2,
  /** Message bus counters (the queue is empty between instants). */
  msgq: 3,
  /** Command queue: counters and commands stamped but not yet applied. */
  cmdq: 4,
  /** Optional command log (NDJSON) since the last full snapshot. */
  cmdlog: 5,
});

/** Layout versions of the kernel chunks (bumped with FORMAT_VERSION on any change). */
export const KERNEL_CHUNK_VERSIONS = Object.freeze({ manifest: 1, sched: 1, msgq: 1, cmdq: 1, cmdlog: 1 });

/** Chunk id of store `storeId` of the domain at registry position `domainId`. */
export function storeChunkId(domainId: number, storeId: number): ChunkId {
  if (!(Number.isInteger(domainId) && domainId >= 0 && domainId < 0xffff && Number.isInteger(storeId) && storeId >= 0 && storeId <= 0xffff)) {
    throw new SnapshotFault('too-large', `no chunk id for store ${storeId} of domain ${domainId}`);
  }
  return (((domainId + 1) << 16) | storeId) >>> 0;
}

/** A data pack the run used (ADR-025): its id and its u32 content hash. */
export interface DataPackRef {
  readonly id: string;
  readonly hash: number;
}

/** JSON values allowed in the header's `config` (same rules as command values). */
export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue };

/** SIMULATION §8.1 header. Written as canonical JSON (keys sorted), so equal headers give equal bytes. */
export interface SnapshotHeader {
  /** The run's `SimConfig` (defined by sim-host, PR G), as a JSON value. */
  readonly config: JsonValue;
  readonly dataPacks: readonly DataPackRef[];
  /** u32; 0 in Phase 0 (no world yet). */
  readonly worldHash: number;
  /** The last processed instant (snapshots are taken between instants). */
  readonly now: number;
  readonly microSteps: number;
  /** The run's u32 RNG seed. */
  readonly seed: number;
  /** u32 global state hash at `now`; checked again after a restore. */
  readonly stateHash: number;
}

export type SnapshotErrorCode =
  /** Not a CSSNAP file (magic). */
  | 'bad-magic'
  /** A format version, flag or codec this build does not read. */
  | 'unsupported-version'
  /** The file ends early. */
  | 'truncated'
  /** A CRC does not match: the bytes were changed. */
  | 'corrupt'
  /** The bytes are intact but do not describe a valid state (structure, ranges, invariants). */
  | 'malformed'
  /** A length exceeds a configured limit. */
  | 'too-large'
  /** Valid, but not for this run: different stores, columns, newer schema, missing migration. */
  | 'incompatible'
  /** Restored, but the recomputed state hash differs from the header's. */
  | 'hash-mismatch'
  /** An unexpected exception (a bug); reported rather than thrown. */
  | 'internal';

export interface SnapshotError {
  readonly code: SnapshotErrorCode;
  readonly message: string;
  /** The chunk concerned, when there is one. */
  readonly chunk?: ChunkId;
}

/** Internal exception carrying a `SnapshotError`; never escapes the public snapshot API. */
export class SnapshotFault extends Error {
  readonly code: SnapshotErrorCode;
  readonly chunk: ChunkId | undefined;
  constructor(code: SnapshotErrorCode, message: string, chunk?: ChunkId) {
    super(message);
    this.name = 'SnapshotFault';
    this.code = code;
    this.chunk = chunk;
  }
  toError(): SnapshotError {
    return this.chunk === undefined ? { code: this.code, message: this.message } : { code: this.code, message: this.message, chunk: this.chunk };
  }
}

/**
 * Converts anything thrown while decoding or validating into a `SnapshotError`: a `SnapshotFault`
 * keeps its code; a `KernelError` (a store, scheduler, bus or queue refusing a state) is
 * `malformed`; anything else is `internal` (a bug, reported instead of thrown).
 */
export function toSnapshotError(e: unknown, chunk?: ChunkId): SnapshotError {
  if (e instanceof SnapshotFault) {
    const f = e.chunk === undefined && chunk !== undefined ? new SnapshotFault(e.code, e.message, chunk) : e;
    return f.toError();
  }
  const message = e instanceof Error ? e.message : String(e);
  const code: SnapshotErrorCode = e instanceof KernelError ? 'malformed' : 'internal';
  return chunk === undefined ? { code, message } : { code, message, chunk };
}
