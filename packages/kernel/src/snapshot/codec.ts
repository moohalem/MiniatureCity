/**
 * Chunk compression (SIMULATION §8.1, PHASE_0_PLAN §4.6): `CompressionStream('deflate-raw')`, which
 * Node 24 and current browsers provide as a global. The kernel's ES2023 environment has no type for
 * it, so the few members used are declared here; at run time the identifier resolves to the host's
 * global (no `globalThis` access, which the determinism lint bans).
 *
 * Compressed bytes are not part of the deterministic identity: two deflate implementations may
 * produce different bytes for the same input. Decoded bytes are what the CRC-checked chunk
 * decoders and the state hash see. Decompression is bounded: it stops as soon as the output would
 * exceed the length the chunk declares, so a forged stream cannot inflate past the reader's limits.
 */
import { SnapshotFault } from './format.js';

interface StreamReader {
  read(): Promise<{ readonly done: boolean; readonly value?: Uint8Array }>;
  cancel(): Promise<void>;
}
interface StreamWriter {
  write(chunk: Uint8Array): Promise<void>;
  close(): Promise<void>;
}
interface ByteTransform {
  readonly readable: { getReader(): StreamReader };
  readonly writable: { getWriter(): StreamWriter };
}
type TransformCtor = new (format: 'deflate-raw') => ByteTransform;

declare const CompressionStream: TransformCtor | undefined;
declare const DecompressionStream: TransformCtor | undefined;

/** True when the host provides `CompressionStream` and `DecompressionStream`. */
export function deflateAvailable(): boolean {
  return typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
}

/** Raw-deflate compression of `bytes`. */
export async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'function') throw new SnapshotFault('unsupported-version', 'CompressionStream is not available on this host');
  return run(new CompressionStream('deflate-raw'), bytes, Infinity);
}

/**
 * Inflates `bytes` and requires exactly `expected` output bytes. Malformed or truncated streams
 * and any other length are `SnapshotFault('malformed')`; output is never allowed to grow past
 * `expected`.
 */
export async function inflateRaw(bytes: Uint8Array, expected: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'function') throw new SnapshotFault('unsupported-version', 'DecompressionStream is not available on this host');
  let out: Uint8Array;
  try {
    out = await run(new DecompressionStream('deflate-raw'), bytes, expected);
  } catch (e) {
    if (e instanceof SnapshotFault) throw e;
    throw new SnapshotFault('malformed', `deflate stream is invalid: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (out.length !== expected) throw new SnapshotFault('malformed', `deflate stream decodes to ${out.length} bytes, expected ${expected}`);
  return out;
}

async function run(t: ByteTransform, input: Uint8Array, limit: number): Promise<Uint8Array> {
  const writer = t.writable.getWriter();
  const reader = t.readable.getReader();
  // Write and read concurrently (the writer waits for the reader under back-pressure). A write
  // failure also errors the readable side, so it is reported by `read()`; keep it from being
  // reported a second time as an unhandled rejection.
  const writing = writer.write(input).then(() => writer.close());
  writing.catch(() => undefined);
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new SnapshotFault('malformed', `deflate stream decodes to more than ${limit} bytes`);
    }
    parts.push(value);
  }
  await writing;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
