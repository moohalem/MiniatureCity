/**
 * Per-chunk schema migrations (SIMULATION §8.2, PHASE_0_PLAN §4.6). Each chunk carries a schema
 * version. When a snapshot holds an older version than the running build, the loader upgrades the
 * chunk's bytes step by step with registered `(from → to)` functions before decoding them; a
 * missing step, a newer version than the build knows, or a migration that throws makes the
 * snapshot `incompatible` (refused with a clear message, never loaded half-converted).
 *
 * Chunk names: `kernel.<name>` for kernel chunks (`kernel.sched`, …) and `<domain>.<store>` for
 * store chunks. Which previous versions a build supports is decided by which migrations it
 * registers (SIMULATION §8.2: the current and the previous one).
 */
import { DetMap } from '../collections/det-map.js';
import { KernelError, requireRange } from '../errors.js';
import { SnapshotFault } from './format.js';

export interface ChunkMigration {
  /** `kernel.<name>` or `<domain>.<store>`. */
  readonly chunk: string;
  readonly from: number;
  /** Greater than `from`. */
  readonly to: number;
  /** Returns the chunk's bytes in the `to` layout. May throw on bytes it cannot convert. */
  migrate(bytes: Uint8Array): Uint8Array;
}

export class SnapshotMigrations {
  readonly #steps = new DetMap<string, ChunkMigration>();

  /** Registers a step; one step per `(chunk, from)`. */
  add(m: ChunkMigration): this {
    requireRange(typeof m.chunk === 'string' && m.chunk.length > 0, 'migration chunk name must be a non-empty string');
    requireRange(
      Number.isInteger(m.from) && Number.isInteger(m.to) && m.from >= 0 && m.to > m.from && m.to <= 0xffff,
      `migration ${m.chunk}: need integers 0 <= from < to <= 65535`,
    );
    requireRange(typeof m.migrate === 'function', `migration ${m.chunk}: migrate must be a function`);
    const key = `${m.chunk}@${m.from}`;
    if (this.#steps.has(key)) throw new KernelError('state', `migration ${key} is already registered`);
    this.#steps.set(key, Object.freeze({ chunk: m.chunk, from: m.from, to: m.to, migrate: m.migrate }));
    return this;
  }

  /**
   * Upgrades `bytes` of chunk `chunk` from version `from` to `to`. Throws `SnapshotFault`:
   * `incompatible` when `from > to` or a step is missing or overshoots, `malformed` when a step
   * throws or returns something other than a `Uint8Array`.
   */
  upgrade(chunk: string, from: number, to: number, bytes: Uint8Array): Uint8Array {
    if (from > to) throw new SnapshotFault('incompatible', `${chunk}: snapshot schema version ${from} is newer than this build's ${to}`);
    let v = from;
    let b = bytes;
    while (v < to) {
      const m = this.#steps.get(`${chunk}@${v}`);
      if (m === undefined) throw new SnapshotFault('incompatible', `${chunk}: no migration from schema version ${v} (this build is at ${to})`);
      if (m.to > to) throw new SnapshotFault('incompatible', `${chunk}: migration ${v} → ${m.to} overshoots version ${to}`);
      let out: unknown;
      try {
        out = m.migrate(b);
      } catch (e) {
        throw new SnapshotFault('malformed', `${chunk}: migration ${v} → ${m.to} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!(out instanceof Uint8Array)) throw new SnapshotFault('malformed', `${chunk}: migration ${v} → ${m.to} returned no bytes`);
      b = out;
      v = m.to;
    }
    return b;
  }
}
