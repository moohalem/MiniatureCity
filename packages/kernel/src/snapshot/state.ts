/**
 * Kernel state ⇄ snapshot chunks (SIMULATION §8, PHASE_0_PLAN §4.6, T4.1).
 *
 * `captureSnapshot` writes, between instants, everything the kernel owns that decides the future
 * of a run: every registered store (manifest + one chunk per store, raw little-endian column bytes
 * over the used range), the scheduler (`sched`), the message counters (`msgq`), the command queue
 * (`cmdq`) and optionally the command log (`cmdlog`); the clock goes in the header. Capturing is
 * pure: it does not change any state, so a run that saves behaves exactly like one that does not.
 *
 * `restoreKernelState` is all-or-nothing: it decodes and validates every chunk against the target
 * objects (store set, schemas and versions, scheduler and queue consistency), and only when all of
 * them are valid installs them. On an error result nothing has changed, except for `hash-mismatch`,
 * which is checked after installing; then the targets hold the snapshot's state and the caller
 * must discard them (the host restores into a freshly built simulation).
 *
 * Determinism guarantee: after a successful restore, every later call sequence produces the same
 * results, handles and state hashes as it would have on the original objects at the moment of
 * capture (tested against uninterrupted runs in `snapshot-restore.property.test.ts`).
 */
import { commandLogFromNdjson, type CommandLog } from '../commands/log.js';
import type { CommandQueue, CommandQueueState } from '../commands/queue.js';
import { canonicalJson, type Command, type StampedCommand } from '../commands/command.js';
import { KernelError } from '../errors.js';
import type { MessageBusState } from '../messages/bus.js';
import { err, ok, type Result } from '../result.js';
import type { DesScheduler, SchedulerState } from '../scheduler/scheduler.js';
import type { StoreRegistry } from '../store/registry.js';
import type { SimClock, SimTime } from '../time.js';
import { SoaTable } from '../store/table.js';
import { PooledArena } from '../store/arena.js';
import { ByteReader, ByteWriter, utf8Decode, utf8Encode } from './bytes.js';
import {
  KERNEL_CHUNK_VERSIONS,
  KERNEL_CHUNKS,
  SnapshotFault,
  storeChunkId,
  toSnapshotError,
  type ChunkCodec,
  type ChunkId,
  type SnapshotError,
  type SnapshotHeader,
} from './format.js';
import { checkJson, decodeCanonicalJson, encodeCanonicalJson } from './json.js';
import type { SnapshotMigrations } from './migrate.js';
import { readSnapshot, type ReadOptions, type SnapshotReader } from './reader.js';
import { createSnapshotWriter, type SnapshotWriter } from './writer.js';

/** The kernel objects of one simulation, as the host owns them (kernel README, integration contract). */
export interface KernelTargets {
  readonly clock: SimClock;
  readonly registry: StoreRegistry;
  readonly scheduler: DesScheduler;
  readonly bus: { exportState(): MessageBusState; prepareRestore(s: MessageBusState): () => void };
  readonly commands: CommandQueue<Command>;
}

/** Header fields the host supplies; `now` and `microSteps` come from the clock. */
export type SnapshotMeta = Omit<SnapshotHeader, 'now' | 'microSteps'>;

export interface CaptureOptions {
  readonly codec?: ChunkCodec;
  /** Written as the optional `cmdlog` chunk. */
  readonly commandLog?: CommandLog;
}

export interface RestoreOptions extends ReadOptions {
  readonly migrations?: SnapshotMigrations;
  /** Recomputes the global state hash after installing; compared with `header.stateHash`. */
  readonly stateHash?: () => number;
  /** Chunk ids the caller decodes itself (e.g. domain extra chunks); any other unknown chunk is refused. */
  readonly otherChunks?: readonly ChunkId[];
}

export interface Restored {
  readonly header: SnapshotHeader;
  /** The `cmdlog` chunk, parsed and validated against the queue's kinds, when present. */
  readonly commandLog: CommandLog | undefined;
  /** The reader, for chunks listed in `otherChunks`. */
  readonly reader: SnapshotReader;
}

/** Arena chunks have no schema of their own: the element type is checked through the manifest. */
export const ARENA_CHUNK_VERSION = 1;

// ---------------------------------------------------------------------------------------------
// Capture

/** Adds every kernel chunk for `k` to `w` (the host adds the header and any domain chunks). */
export function writeKernelChunks(w: SnapshotWriter, k: KernelTargets, opts: Pick<CaptureOptions, 'commandLog'> = {}): void {
  const stores = k.registry.stores();
  const domains = k.registry.domains();
  const manifest = stores.map((s) => {
    const domain = domains[s.domainId] ?? '';
    const chunk = storeChunkId(s.domainId, s.storeId);
    const store = s.store;
    if (store instanceof SoaTable) {
      const cols = store.schema.columns;
      return { chunk, columns: Object.keys(cols).map((n) => [n, cols[n] ?? '']), domain, kind: 'table', name: store.name, version: store.schema.version };
    }
    if (store instanceof PooledArena) {
      return { chunk, domain, kind: 'arena', name: store.name, type: store.type, version: ARENA_CHUNK_VERSION };
    }
    throw new KernelError('state', `store '${store.name}' is neither a table nor an arena`);
  });
  w.chunk(KERNEL_CHUNKS.manifest, KERNEL_CHUNK_VERSIONS.manifest, encodeCanonicalJson({ stores: manifest }));
  stores.forEach((s, i) => {
    const m = manifest[i] as { chunk: number; version: number };
    w.chunk(m.chunk, m.version, encodeSegments(s.store));
  });
  w.chunk(KERNEL_CHUNKS.sched, KERNEL_CHUNK_VERSIONS.sched, encodeScheduler(k.scheduler.exportState()));
  w.chunk(KERNEL_CHUNKS.msgq, KERNEL_CHUNK_VERSIONS.msgq, encodeBus(k.bus.exportState()));
  w.chunk(KERNEL_CHUNKS.cmdq, KERNEL_CHUNK_VERSIONS.cmdq, encodeQueue(k.commands.exportState()));
  if (opts.commandLog !== undefined) {
    // Same rule as queued commands (F11): a command whose canonical JSON would not reproduce it
    // exactly (e.g. -0 written as 0) is refused instead of being silently rewritten.
    for (const c of opts.commandLog.entries()) requireExactJson(c.cmd, `logged command ${c.cseq}`);
    w.chunk(KERNEL_CHUNKS.cmdlog, KERNEL_CHUNK_VERSIONS.cmdlog, utf8Encode(opts.commandLog.toNdjson()));
  }
}

/**
 * Captures a snapshot of `k` between instants. Throws `KernelError` for a programming error
 * (registry not sealed, messages pending, scheduler draining, invalid header values or a command
 * that has no exact JSON form).
 */
export async function captureSnapshot(k: KernelTargets, meta: SnapshotMeta, opts: CaptureOptions = {}): Promise<Uint8Array> {
  const w = createSnapshotWriter();
  w.header({ ...meta, now: k.clock.now, microSteps: k.clock.microSteps });
  writeKernelChunks(w, k, opts);
  return w.finish(opts.codec ?? 'none');
}

/** Store chunk payload: u32 segment count, u32 byte length per segment, then the segment bytes. */
export function encodeSegments(store: { forEachSegment(fn: (s: number, b: Uint8Array) => void): void }): Uint8Array {
  const segs: Uint8Array[] = [];
  store.forEachSegment((_, b) => segs.push(b));
  const w = new ByteWriter();
  w.u32(segs.length);
  for (const b of segs) w.u32(b.length);
  for (const b of segs) w.bytes(b);
  return w.finish();
}

/** Splits a store chunk payload into its segments (views into `bytes`). */
export function decodeSegments(bytes: Uint8Array, what = 'store chunk'): Uint8Array[] {
  const r = new ByteReader(bytes, what);
  const n = r.count(4);
  const lens = r.u32s(n);
  const out: Uint8Array[] = [];
  for (const len of lens) out.push(r.bytes(len));
  r.end();
  return out;
}

function encodeScheduler(s: SchedulerState): Uint8Array {
  const w = new ByteWriter();
  w.f64(s.farBucket);
  w.f64(s.horizon);
  w.f64(s.seq);
  const c = s.slots;
  w.u32(c.state.length);
  w.f64s(c.time);
  w.u16s(c.order);
  w.f64s(c.seq);
  w.u16s(c.kind);
  w.u32s(c.target);
  w.u32s(c.arg);
  w.u32s(c.rec);
  w.bytes(c.gen);
  w.bytes(c.state);
  w.u32(s.free.length);
  w.u32s(s.free);
  w.u32(s.heap.length);
  w.u32s(s.heap);
  w.u32(s.far.length);
  for (const b of s.far) {
    w.f64(b.key);
    w.u32(b.slots.length);
    w.u32s(b.slots);
  }
  const r = s.recurring;
  w.u32(r.live.length);
  w.f64s(r.period);
  w.f64s(r.phase);
  w.u16s(r.kind);
  w.u32s(r.target);
  w.u16s(r.order);
  w.bytes(r.gen);
  w.bytes(r.live);
  w.u32s(r.pending);
  w.u32(r.free.length);
  w.u32s(r.free);
  return w.finish();
}

function decodeScheduler(bytes: Uint8Array): SchedulerState {
  const r = new ByteReader(bytes, 'sched');
  const farBucket = r.f64();
  const horizon = r.f64();
  const seq = r.f64();
  const hw = r.count(34);
  const slots = {
    time: r.f64s(hw),
    order: r.u16s(hw),
    seq: r.f64s(hw),
    kind: r.u16s(hw),
    target: r.u32s(hw),
    arg: r.u32s(hw),
    rec: r.u32s(hw),
    gen: r.u8s(hw),
    state: r.u8s(hw),
  };
  const free = r.u32s(r.count(4));
  const heap = r.u32s(r.count(4));
  const nb = r.count(12);
  const far: { key: number; slots: Uint32Array }[] = [];
  for (let k = 0; k < nb; k++) {
    const key = r.f64();
    far.push({ key, slots: r.u32s(r.count(4)) });
  }
  const rhw = r.count(30);
  const recurring = {
    period: r.f64s(rhw),
    phase: r.f64s(rhw),
    kind: r.u16s(rhw),
    target: r.u32s(rhw),
    order: r.u16s(rhw),
    gen: r.u8s(rhw),
    live: r.u8s(rhw),
    pending: r.u32s(rhw),
    free: new Uint32Array(0),
  };
  const rfree = r.u32s(r.count(4));
  r.end();
  return { farBucket, horizon, seq, slots, free, heap, far, recurring: { ...recurring, free: rfree } };
}

function encodeBus(s: MessageBusState): Uint8Array {
  const w = new ByteWriter();
  w.f64(s.seq);
  w.f64(s.delivered);
  w.u32(0); // pending messages: always none between instants (format kept for safety, SIMULATION §8.1)
  return w.finish();
}

function decodeBus(bytes: Uint8Array): MessageBusState {
  const r = new ByteReader(bytes, 'msgq');
  const seq = r.f64();
  const delivered = r.f64();
  const pending = r.u32();
  if (pending !== 0) r.fail(`${pending} undelivered messages (snapshots are taken between instants)`);
  r.end();
  return { seq, delivered };
}

function encodeQueue(s: CommandQueueState<Command>): Uint8Array {
  const w = new ByteWriter();
  w.f64(s.nextCseq);
  w.f64(s.lastReceivedAt);
  w.f64(s.lastApplyAt);
  w.f64(s.applied);
  w.u32(s.pending.length);
  for (const c of s.pending) {
    w.f64(c.applyAt);
    w.f64(c.cseq);
    requireExactJson(c.cmd, `queued command ${c.cseq}`);
    w.string(canonicalJson(c.cmd));
  }
  return w.finish();
}

/** Throws `KernelError('range')` unless `cmd` has an exact canonical JSON form (no -0, NaN, …). */
function requireExactJson(cmd: unknown, what: string): void {
  try {
    checkJson(cmd);
  } catch (e) {
    throw new KernelError('range', `${what} cannot be saved exactly: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function decodeQueue(bytes: Uint8Array): CommandQueueState<Command> {
  const r = new ByteReader(bytes, 'cmdq');
  const nextCseq = r.f64();
  const lastReceivedAt = r.f64();
  const lastApplyAt = r.f64();
  const applied = r.f64();
  const n = r.count(20);
  const pending: StampedCommand[] = [];
  for (let k = 0; k < n; k++) {
    const applyAt = r.f64() as SimTime;
    const cseq = r.f64();
    const cmd = decodeCanonicalJson(r.bytes(r.u32()), `cmdq command ${k}`);
    pending.push({ applyAt, cseq, cmd: cmd as unknown as Command });
  }
  r.end();
  return { nextCseq, lastReceivedAt, lastApplyAt, applied, pending };
}

// ---------------------------------------------------------------------------------------------
// Restore

interface ManifestEntry {
  readonly chunk: number;
  readonly domain: string;
  readonly name: string;
  readonly kind: 'table' | 'arena';
  readonly version: number;
  /** Tables: `[name, type]` in column order. */
  readonly columns: readonly (readonly [string, string])[] | undefined;
  /** Arenas: element type. */
  readonly type: string | undefined;
}

function parseManifest(bytes: Uint8Array): ManifestEntry[] {
  const v = decodeCanonicalJson(bytes, 'manifest');
  const bad = (m: string): never => {
    throw new SnapshotFault('malformed', `manifest: ${m}`, KERNEL_CHUNKS.manifest);
  };
  if (typeof v !== 'object' || v === null || Array.isArray(v) || Object.keys(v).join(',') !== 'stores') bad('expected {stores}');
  const stores = (v as { readonly stores: unknown }).stores;
  if (!Array.isArray(stores)) return bad('stores must be an array');
  return (stores as unknown[]).map((e, i): ManifestEntry => {
    if (typeof e !== 'object' || e === null || Array.isArray(e)) return bad(`stores[${i}] must be an object`);
    const o = e as Readonly<Record<string, unknown>>;
    const kind = o['kind'];
    const keys = Object.keys(o).join(',');
    if (kind === 'table' ? keys !== 'chunk,columns,domain,kind,name,version' : kind === 'arena' ? keys !== 'chunk,domain,kind,name,type,version' : true) {
      bad(`stores[${i}] has unexpected fields (${keys})`);
    }
    const chunk = o['chunk'];
    const version = o['version'];
    const domain = o['domain'];
    const name = o['name'];
    if (!(typeof chunk === 'number' && Number.isInteger(chunk) && chunk >= 0x1_0000 && chunk <= 0xffff_ffff)) bad(`stores[${i}].chunk is invalid`);
    if (!(typeof version === 'number' && Number.isInteger(version) && version >= 0 && version <= 0xffff)) bad(`stores[${i}].version is invalid`);
    if (typeof domain !== 'string' || typeof name !== 'string') bad(`stores[${i}] needs string domain and name`);
    let columns: (readonly [string, string])[] | undefined;
    let type: string | undefined;
    if (kind === 'table') {
      const cols = o['columns'];
      if (!Array.isArray(cols)) return bad(`stores[${i}].columns must be an array`);
      columns = (cols as unknown[]).map((c, j) => {
        if (!Array.isArray(c) || c.length !== 2 || typeof c[0] !== 'string' || typeof c[1] !== 'string') return bad(`stores[${i}].columns[${j}] must be [name, type]`);
        return [c[0], c[1]] as const;
      });
    } else {
      const t = o['type'];
      if (typeof t !== 'string') bad(`stores[${i}].type must be a string`);
      type = t as string;
    }
    return { chunk: chunk as number, domain: domain as string, name: name as string, kind: kind as 'table' | 'arena', version: version as number, columns, type };
  });
}

/** Restores `k` from a parsed snapshot. All-or-nothing; see the module comment. Never throws. */
export function restoreKernelState(reader: SnapshotReader, k: KernelTargets, opts: RestoreOptions = {}): Result<Restored, SnapshotError> {
  let at: ChunkId | undefined;
  const commits: (() => void)[] = [];
  let commandLog: CommandLog | undefined;
  try {
    if (!k.registry.sealed) throw new KernelError('state', 'restore needs a sealed store registry');
    const header = reader.header;
    const used: number[] = [];
    const take = (id: number, name: keyof typeof KERNEL_CHUNKS, required: boolean): Uint8Array | undefined => {
      at = id;
      const c = reader.chunk(id);
      if (c === undefined) {
        if (required) throw new SnapshotFault('incompatible', `snapshot has no '${name}' chunk`, id);
        return undefined;
      }
      used.push(id);
      const current = KERNEL_CHUNK_VERSIONS[name];
      return c.schemaVersion === current ? c.bytes : upgrade(opts.migrations, `kernel.${name}`, c.schemaVersion, current, c.bytes);
    };

    const manifest = parseManifest(take(KERNEL_CHUNKS.manifest, 'manifest', true) as Uint8Array);
    const stores = k.registry.stores();
    const domains = k.registry.domains();
    if (manifest.length !== stores.length) {
      throw new SnapshotFault('incompatible', `snapshot has ${manifest.length} stores, this run has ${stores.length}`, KERNEL_CHUNKS.manifest);
    }
    const matched = new Uint8Array(manifest.length);
    for (const s of stores) {
      const domain = domains[s.domainId] ?? '';
      const store = s.store;
      const idx = manifest.findIndex((m) => m.domain === domain && m.name === store.name);
      const m = manifest[idx];
      if (m === undefined || matched[idx] === 1) throw new SnapshotFault('incompatible', `snapshot has no store '${domain}.${store.name}'`, KERNEL_CHUNKS.manifest);
      matched[idx] = 1;
      at = m.chunk;
      const chunk = reader.chunk(m.chunk);
      if (chunk === undefined) throw new SnapshotFault('malformed', `store '${domain}.${store.name}' has no chunk`, m.chunk);
      if (chunk.schemaVersion !== m.version) throw new SnapshotFault('malformed', `chunk version ${chunk.schemaVersion} != manifest version ${m.version}`, m.chunk);
      used.push(m.chunk);
      const current = checkStoreShape(m, store, `${domain}.${store.name}`);
      const bytes = m.version === current ? chunk.bytes : upgrade(opts.migrations, `${domain}.${store.name}`, m.version, current, chunk.bytes);
      commits.push(store.prepareRestore(decodeSegments(bytes, `${domain}.${store.name}`)));
    }

    const sched = decodeScheduler(take(KERNEL_CHUNKS.sched, 'sched', true) as Uint8Array);
    if (sched.farBucket !== k.scheduler.farBucket) {
      throw new SnapshotFault('incompatible', `snapshot far-queue bucket ${sched.farBucket} != this run's ${k.scheduler.farBucket}`, KERNEL_CHUNKS.sched);
    }
    commits.push(k.scheduler.prepareRestore(sched, header.now));
    const bus = decodeBus(take(KERNEL_CHUNKS.msgq, 'msgq', true) as Uint8Array);
    commits.push(k.bus.prepareRestore(bus));
    const queue = decodeQueue(take(KERNEL_CHUNKS.cmdq, 'cmdq', true) as Uint8Array);
    commits.push(k.commands.prepareRestore(queue, header.now));
    const logBytes = take(KERNEL_CHUNKS.cmdlog, 'cmdlog', false);
    if (logBytes !== undefined) {
      const parsed = commandLogFromNdjson(utf8Decode(logBytes, 'cmdlog'), k.commands.kinds);
      if (!parsed.ok) throw new SnapshotFault('malformed', `cmdlog line ${parsed.error.line}: ${parsed.error.message}`, KERNEL_CHUNKS.cmdlog);
      commandLog = parsed.value;
    }
    at = undefined;
    const allowed = opts.otherChunks ?? [];
    for (const id of reader.chunkIds) {
      if (!used.includes(id) && !allowed.includes(id)) throw new SnapshotFault('incompatible', `unknown chunk ${id}`, id);
    }
    const clock = k.clock;
    commits.push(() => clock.restore(header.now as SimTime, header.microSteps));
  } catch (e) {
    return err(toSnapshotError(e, at));
  }
  for (const c of commits) c();
  if (opts.stateHash !== undefined) {
    const h = opts.stateHash() >>> 0;
    if (h !== reader.header.stateHash) {
      return err({ code: 'hash-mismatch', message: `restored state hash ${h} != snapshot's ${reader.header.stateHash}; discard the restored objects` });
    }
  }
  return ok(Object.freeze({ header: reader.header, commandLog, reader }));
}

/** `readSnapshot` + `restoreKernelState`. Never throws. */
export async function restoreSnapshot(bytes: Uint8Array, k: KernelTargets, opts: RestoreOptions = {}): Promise<Result<Restored, SnapshotError>> {
  const r = await readSnapshot(bytes, opts);
  return r.ok ? restoreKernelState(r.value, k, opts) : r;
}

function upgrade(m: SnapshotMigrations | undefined, chunk: string, from: number, to: number, bytes: Uint8Array): Uint8Array {
  if (m === undefined) {
    throw new SnapshotFault('incompatible', `${chunk}: snapshot schema version ${from}, this build reads ${to} and has no migrations`);
  }
  return m.upgrade(chunk, from, to, bytes);
}

/**
 * The schema version the running store expects. Throws `incompatible` when the manifest's kind
 * differs, or when the versions are equal but the columns (or arena type) differ: a column change
 * without a version bump (SIMULATION §8.2).
 */
function checkStoreShape(m: ManifestEntry, store: unknown, what: string): number {
  if (store instanceof SoaTable) {
    if (m.kind !== 'table') throw new SnapshotFault('incompatible', `${what}: snapshot has an arena, this run a table`, m.chunk);
    const cols = store.schema.columns;
    const names = Object.keys(cols);
    const current = store.schema.version;
    const same = m.columns !== undefined && m.columns.length === names.length && m.columns.every(([n, t], i) => n === names[i] && t === cols[n]);
    if (m.version === current && !same) throw new SnapshotFault('incompatible', `${what}: columns differ at the same schema version ${current}`, m.chunk);
    return current;
  }
  if (store instanceof PooledArena) {
    if (m.kind !== 'arena') throw new SnapshotFault('incompatible', `${what}: snapshot has a table, this run an arena`, m.chunk);
    if (m.version === ARENA_CHUNK_VERSION && m.type !== store.type) throw new SnapshotFault('incompatible', `${what}: arena type ${String(m.type)} != ${store.type}`, m.chunk);
    return ARENA_CHUNK_VERSION;
  }
  throw new KernelError('state', `${what} is neither a table nor an arena`);
}
