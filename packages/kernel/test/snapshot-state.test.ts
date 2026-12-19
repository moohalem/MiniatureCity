/**
 * Kernel state ⇄ snapshot: store-set and schema compatibility, migrations, and validation of every
 * component's restored state (tables, arenas, scheduler, bus, command queue). A refused restore
 * changes nothing (all-or-nothing, PHASE_0_PLAN T4.1).
 */
import { describe, expect, it } from 'vitest';
import {
  captureSnapshot,
  CommandLog,
  CommandQueue,
  createScheduler,
  createSnapshotWriter,
  decodeSegments,
  defineSchema,
  encodeSegments,
  eventKind,
  KERNEL_CHUNKS,
  KernelError,
  MessageBus,
  readSnapshot,
  restoreSnapshot,
  SimClock,
  simTime,
  SnapshotMigrations,
  storeChunkId,
  StoreRegistry,
  type Duration,
  type SchedulerState,
  type SnapshotMeta,
  type TableSchema,
} from '../src/index.js';
import { HOUR, MINUTE } from '../src/index.js';
import { defaultLive, Scenario, type ScenarioConfig } from './support/snapshot-scenario.js';

const META: SnapshotMeta = { config: null, dataPacks: [], worldHash: 0, seed: 1, stateHash: 0 };
const CFG: ScenarioConfig = { seed: 99, agents: 30, live: defaultLive(20, HOUR, 99) };

/** Minimal kernel targets with one table of the given schema (and an arena). */
function mini(schema: TableSchema, opts: { arena?: boolean; extraDomain?: boolean; farBucket?: number } = {}) {
  const clock = new SimClock();
  const registry = new StoreRegistry();
  const tok = registry.registerDomain('toy', 1);
  const table = registry.createTable(tok, schema);
  const arena = opts.arena === false ? undefined : registry.createArena(tok, 'blob', 'f64');
  if (opts.extraDomain === true) registry.createTable(registry.registerDomain('more', 2), defineSchema({ name: 'extra', version: 1, columns: { x: 'u8' } }));
  registry.seal();
  const scheduler = createScheduler(clock, opts.farBucket === undefined ? {} : { farBucket: opts.farBucket });
  const bus = new MessageBus<{ m: { x: number } }>(clock);
  bus.register('m', 'toy');
  bus.seal();
  const commands = new CommandQueue({ kinds: ['go'] });
  return { clock, registry, scheduler, bus, commands, table, arena };
}

const ITEM_V1 = defineSchema({ name: 'item', version: 1, columns: { a: 'u32' } });
const ITEM_V1_CHANGED = defineSchema({ name: 'item', version: 1, columns: { a: 'i32' } });
const ITEM_V2 = defineSchema({ name: 'item', version: 2, columns: { a: 'u32', b: 'f64' } });

async function sample() {
  const k = mini(ITEM_V1);
  for (let i = 0; i < 5; i++) {
    const r = k.table.index(k.table.alloc());
    (k.table.col('a' as never) as Uint32Array)[r] = 10 + i;
  }
  k.table.free(2 as never); // slot 2, generation 0
  k.arena?.push([1.5, -0, Number.NaN]);
  k.scheduler.schedule(simTime(5), eventKind(1), 3, 4, 5);
  k.commands.submit({ k: 'go', n: 1 }, k.clock.now);
  return { k, bytes: await captureSnapshot(k, META) };
}

/** Re-encodes a snapshot with chunk `id` replaced (or removed when `f` returns undefined). */
async function rewrite(bytes: Uint8Array, id: number, f: (b: Uint8Array) => Uint8Array | undefined, extra?: [number, Uint8Array]): Promise<Uint8Array> {
  const r = await readSnapshot(bytes);
  if (!r.ok) throw new Error(r.error.message);
  const w = createSnapshotWriter();
  w.header(r.value.header);
  for (const c of r.value.chunkIds) {
    const ch = r.value.chunk(c);
    if (ch === undefined) continue;
    const b = c === id ? f(ch.bytes) : ch.bytes;
    if (b !== undefined) w.chunk(c, ch.schemaVersion, b);
  }
  if (extra !== undefined) w.chunk(extra[0], 1, extra[1]);
  return w.finish();
}

describe('compatibility of the store set and schemas', () => {
  it('restores into an identically built target, bit for bit (-0 kept, NaN canonical)', async () => {
    const { bytes } = await sample();
    const t = mini(ITEM_V1);
    const r = await restoreSnapshot(bytes, t);
    expect(r.ok).toBe(true);
    expect(await captureSnapshot(t, META)).toEqual(bytes);
    expect(Object.is(t.arena?.get(0, 1), -0)).toBe(true);
    expect(t.table.count).toBe(4);
    expect(t.commands.pending).toBe(1);
    expect(t.scheduler.size).toBe(1);
  });

  it('refuses a different store set, kind, columns or a newer version', async () => {
    const { bytes } = await sample();
    const codeOf = async (t: ReturnType<typeof mini>) => {
      const r = await restoreSnapshot(bytes, t);
      return r.ok ? 'ok' : r.error.code;
    };
    expect(await codeOf(mini(ITEM_V1, { extraDomain: true }))).toBe('incompatible');
    expect(await codeOf(mini(ITEM_V1, { arena: false }))).toBe('incompatible');
    expect(await codeOf(mini(defineSchema({ name: 'other', version: 1, columns: { a: 'u32' } })))).toBe('incompatible');
    expect(await codeOf(mini(ITEM_V1_CHANGED))).toBe('incompatible'); // column change without a version bump
    expect(await codeOf(mini(defineSchema({ name: 'item', version: 0, columns: { a: 'u32' } })))).toBe('incompatible'); // snapshot is newer
    expect(await codeOf(mini(ITEM_V2))).toBe('incompatible'); // older snapshot, no migration
    expect(await codeOf(mini(ITEM_V1, { farBucket: 0 }))).toBe('incompatible');
  });

  it('migrates an older table chunk (v1 → v2 adds a zeroed f64 column)', async () => {
    const { bytes } = await sample();
    const migrations = new SnapshotMigrations().add({
      chunk: 'toy.item',
      from: 1,
      to: 2,
      migrate(b) {
        const segs = decodeSegments(b);
        const hw = new DataView((segs[1] as Uint8Array).slice().buffer).getUint32(0, true);
        const all = [segs[0] as Uint8Array, new Uint8Array(hw * 8), ...segs.slice(1)];
        return encodeSegments({ forEachSegment: (fn) => all.forEach((s, i) => fn(i, s)) });
      },
    });
    const t = mini(ITEM_V2);
    const r = await restoreSnapshot(bytes, t, { migrations });
    expect(r.ok).toBe(true);
    const a = t.table.col('a' as never) as Uint32Array;
    const b = t.table.col('b' as never) as Float64Array;
    expect([...a.subarray(0, 5)]).toEqual([10, 11, 0, 13, 14]);
    expect([...b.subarray(0, 5)]).toEqual([0, 0, 0, 0, 0]);
    expect(t.table.checkInvariants()).toEqual([]);
  });

  it('refuses unknown and missing chunks, accepts listed extra chunks', async () => {
    const { bytes } = await sample();
    const extra = await rewrite(bytes, -1, (b) => b, [0x9_0000, Uint8Array.of(1)]);
    const r1 = await restoreSnapshot(extra, mini(ITEM_V1));
    expect(!r1.ok && r1.error).toMatchObject({ code: 'incompatible', chunk: 0x9_0000 });
    const r2 = await restoreSnapshot(extra, mini(ITEM_V1), { otherChunks: [0x9_0000] });
    expect(r2.ok && [...(r2.value.reader.chunk(0x9_0000)?.bytes ?? [])]).toEqual([1]);
    for (const id of [KERNEL_CHUNKS.manifest, KERNEL_CHUNKS.sched, KERNEL_CHUNKS.msgq, KERNEL_CHUNKS.cmdq]) {
      const r = await restoreSnapshot(await rewrite(bytes, id, () => undefined), mini(ITEM_V1));
      expect(!r.ok && r.error.code, `without chunk ${id}`).toBe('incompatible');
    }
    const noStore = await restoreSnapshot(await rewrite(bytes, storeChunkId(0, 0), () => undefined), mini(ITEM_V1));
    expect(!noStore.ok && noStore.error.code).toBe('malformed');
  });

  it('reports a state-hash mismatch after installing', async () => {
    const { bytes } = await sample();
    const r = await restoreSnapshot(bytes, mini(ITEM_V1), { stateHash: () => 1 });
    expect(!r.ok && r.error.code).toBe('hash-mismatch');
  });
});

describe('a refused restore changes nothing', () => {
  const tampered: [string, number, (b: Uint8Array) => Uint8Array][] = [
    ['table count', storeChunkId(0, 0), (b) => patchSegment(b, 1, (v) => v.setUint32(4, 99, true))],
    ['table live flag', storeChunkId(0, 0), (b) => patchSegment(b, 3, (v) => v.setUint8(0, 2))],
    ['table freed row not zero', storeChunkId(0, 0), (b) => patchSegment(b, 0, (v) => v.setUint32(8, 1, true))],
    ['table segment count', storeChunkId(0, 0), (b) => encodeSegments({ forEachSegment: (fn) => decodeSegments(b).slice(1).forEach((s, i) => fn(i, s)) })],
    ['table trailing bytes', storeChunkId(0, 0), (b) => Uint8Array.from([...b, 0])],
    ['arena block count', storeChunkId(0, 1), (b) => patchSegment(b, 1, (v) => v.setUint32(4, 5, true))],
    ['arena block overruns top', storeChunkId(0, 1), (b) => patchSegment(b, 2, (v) => v.setUint32(0, 4, true))],
    ['bus has pending messages', KERNEL_CHUNKS.msgq, (b) => patch(b, (v) => v.setUint32(16, 1, true))],
    ['bus delivered > seq', KERNEL_CHUNKS.msgq, (b) => patch(b, (v) => v.setFloat64(8, 1, true))],
    ['queue cursor', KERNEL_CHUNKS.cmdq, (b) => patch(b, (v) => v.setFloat64(24, 1, true))],
    ['scheduler seq', KERNEL_CHUNKS.sched, (b) => patch(b, (v) => v.setFloat64(16, 0, true))],
    ['scheduler horizon', KERNEL_CHUNKS.sched, (b) => patch(b, (v) => v.setFloat64(8, 0.5, true))],
    ['scheduler truncated', KERNEL_CHUNKS.sched, (b) => b.subarray(0, b.length - 1)],
    ['manifest not canonical', KERNEL_CHUNKS.manifest, (b) => Uint8Array.from([0x20, ...b])],
  ];
  for (const [what, id, f] of tampered) {
    it(what, async () => {
      const { bytes } = await sample();
      const bad = await rewrite(bytes, id, f);
      const t = mini(ITEM_V1);
      t.table.alloc();
      t.scheduler.schedule(simTime(9), eventKind(2), 1);
      const before = await captureSnapshot(t, META);
      const r = await restoreSnapshot(bad, t);
      expect(['malformed', 'truncated']).toContain(!r.ok && r.error.code);
      expect(await captureSnapshot(t, META)).toEqual(before);
    });
  }
});

function patch(b: Uint8Array, f: (v: DataView) => void): Uint8Array {
  const out = b.slice();
  f(new DataView(out.buffer));
  return out;
}
function patchSegment(b: Uint8Array, seg: number, f: (v: DataView) => void): Uint8Array {
  const segs = decodeSegments(b).map((s) => s.slice());
  const s = segs[seg] as Uint8Array;
  f(new DataView(s.buffer));
  return encodeSegments({ forEachSegment: (fn) => segs.forEach((x, i) => fn(i, x)) });
}

describe('component state validation', () => {
  function busy() {
    const s = new Scenario(CFG);
    s.runUntil(40 * MINUTE);
    return s;
  }

  it('the scheduler rejects every kind of inconsistent state, and accepts its own', () => {
    const s = busy();
    const st = s.scheduler.exportState();
    expect(() => s.scheduler.prepareRestore(st, s.clock.now)).not.toThrow();
    const pend = [...st.slots.state].findIndex((x) => x === 1);
    const freeSlot = st.free[0] ?? -1;
    type Mutable<T> = { -readonly [K in keyof T]: T[K] };
    type MutState = Omit<Mutable<SchedulerState>, 'slots' | 'far'> & { slots: Mutable<SchedulerState['slots']>; far: { key: number; slots: Uint32Array }[] };
    const copy = (f: (c: MutState) => void): SchedulerState => {
      const c = structuredClone(st) as never;
      f(c);
      return c;
    };
    const bad: [string, SchedulerState, number?][] = [
      ['pending before now', st, s.clock.now + 10 * HOUR],
      ['bucket', copy((c) => (c.farBucket = 5))],
      ['seq', copy((c) => (c.seq = 1))],
      ['state value', copy((c) => (c.slots.state[pend] = 7))],
      ['pending slot also free', copy((c) => (c.free = Uint32Array.from([...c.free, pend])))],
      ['slot lost', copy((c) => (c.heap = c.heap.slice(1)))],
      ['heap order', copy((c) => c.heap.reverse())],
      ['free slot not cleared', copy((c) => freeSlot >= 0 && (c.slots.time[freeSlot] = 1))],
      ['duplicate seq', copy((c) => (c.slots.seq[pend] = c.slots.seq[[...c.slots.state].findIndex((x, i) => x === 1 && i !== pend)] ?? 0))],
      ['column lengths', copy((c) => (c.slots.arg = c.slots.arg.slice(1)))],
      ['series broken', copy((c) => (c.recurring.pending[0] = 0))],
      ['series period', copy((c) => (c.recurring.period[0] = 0))],
      ['occurrence mismatch', copy((c) => c.slots.rec.forEach((r, i) => r !== 0xffff_ffff && c.slots.state[i] === 1 && (c.slots.target[i] = 12345)))],
      ['far bucket wrong key', copy((c) => c.far[0] !== undefined && (c.far[0] = { key: c.far[0].key + 1, slots: c.far[0].slots }))],
    ];
    expect(st.far.length).toBeGreaterThan(0);
    expect(freeSlot).toBeGreaterThanOrEqual(0);
    const before = s.scheduler.hash();
    for (const [what, state, now] of bad) {
      expect(() => s.scheduler.prepareRestore(state, now ?? s.clock.now), what).toThrow(KernelError);
    }
    expect(s.scheduler.hash()).toBe(before);
  });

  it('the command queue rejects inconsistent state', () => {
    const q = new CommandQueue({ kinds: ['go'] });
    q.submit({ k: 'go' }, simTime(10));
    q.submit({ k: 'go', x: [1, 'a'] }, simTime(10));
    q.takeDue(simTime(11));
    q.submit({ k: 'go' }, simTime(20));
    const st = q.exportState();
    expect(() => q.prepareRestore(st, 20)).not.toThrow();
    const bad = [
      { ...st, nextCseq: 9 },
      { ...st, applied: -1 },
      { ...st, pending: [{ ...st.pending[0], cseq: 7 }] },
      { ...st, pending: [{ ...st.pending[0], applyAt: 20 }] },
      { ...st, pending: [{ ...st.pending[0], cmd: { k: 'nope' } }] },
      { ...st, lastApplyAt: 99 },
      { ...st, lastReceivedAt: 0 },
    ];
    for (const b of bad) expect(() => q.prepareRestore(b as never, 20)).toThrow(KernelError);
    expect(() => q.prepareRestore({ ...st, pending: [], nextCseq: 2, lastApplyAt: 21 }, 20)).toThrow(KernelError);
  });

  it('the bus refuses export with messages pending and restore when not idle', () => {
    const k = mini(ITEM_V1);
    k.bus.send('m', { x: 1 });
    expect(() => k.bus.exportState()).toThrow(KernelError);
    expect(() => k.bus.prepareRestore({ seq: 0, delivered: 0 })).toThrow(KernelError);
    k.bus.flush(simTime(0));
    expect(() => k.bus.prepareRestore({ seq: 1, delivered: 2 })).toThrow(KernelError);
    expect(k.bus.exportState()).toEqual({ seq: 1, delivered: 1 });
  });

  it('capture refuses states that are not between instants', async () => {
    const k = mini(ITEM_V1);
    k.bus.send('m', { x: 1 });
    await expect(captureSnapshot(k, META)).rejects.toThrow(KernelError);
    k.bus.flush(simTime(0));
    k.scheduler.schedule(simTime(1), eventKind(1), 0);
    let inside: Promise<unknown> | undefined;
    k.scheduler.drainAt(simTime(1), () => {
      inside = captureSnapshot(k, META);
    });
    await expect(inside).rejects.toThrow(KernelError);
    const open = new StoreRegistry();
    open.registerDomain('x', 0);
    await expect(captureSnapshot({ ...k, registry: open }, META)).rejects.toThrow(KernelError);
    // -0 cannot even be queued any more (PR 0): checkCommand refuses it before it is stamped.
    expect(() => k.commands.submit({ k: 'go', v: -0 }, simTime(1))).toThrow(/negative zero/);
    expect(k.commands.pending).toBe(0);
  });

  it('refuses a command log holding a command with -0 (F11; review on PR #7; defence in depth)', async () => {
    // The queue no longer accepts -0 (PR 0), but CommandLog.append does not validate, so capture
    // keeps its own exact-JSON check for a log built by hand.
    const log = new CommandLog();
    const k = mini(ITEM_V1);
    const q = new CommandQueue({ kinds: ['go'], log });
    expect(() => q.submit({ k: 'go', v: -0 }, simTime(0))).toThrow(/negative zero/);
    expect(log.size).toBe(0);
    log.append({ applyAt: simTime(1), cseq: 0, cmd: { k: 'go', v: -0 } });
    const t = { ...k, commands: q };
    await expect(captureSnapshot(t, META)).resolves.toBeInstanceOf(Uint8Array); // without the log: fine
    await expect(captureSnapshot(t, META, { commandLog: log })).rejects.toThrow(/logged command 0 cannot be saved exactly/);
    const clean = new CommandLog();
    clean.append({ applyAt: simTime(1), cseq: 0, cmd: { k: 'go', v: 0 } });
    await expect(captureSnapshot(t, META, { commandLog: clean })).resolves.toBeInstanceOf(Uint8Array);
  });

  it('restore refuses -0 in a serialized queued or logged command, changing nothing (PR 0)', async () => {
    const { bytes } = await sample();
    const enc = new TextEncoder();
    // cmdq: 4 f64 counters, u32 count, then per command f64 applyAt, f64 cseq, u32 length, JSON.
    const forged = await rewrite(bytes, KERNEL_CHUNKS.cmdq, (b) => {
      const json = enc.encode('{"k":"go","n":-0}');
      const out = new Uint8Array(56 + json.length);
      out.set(b.subarray(0, 52));
      new DataView(out.buffer).setUint32(52, json.length, true);
      out.set(json, 56);
      return out;
    });
    const t = mini(ITEM_V1);
    const before = await captureSnapshot(t, META);
    const r = await restoreSnapshot(forged, t);
    expect(!r.ok && r.error.code).toBe('malformed');
    expect(await captureSnapshot(t, META)).toEqual(before);

    const withLog = await rewrite(bytes, -1, (b) => b, [KERNEL_CHUNKS.cmdlog, enc.encode('{"applyAt":1,"cmd":{"k":"go","v":-0},"cseq":0}\n')]);
    const r2 = await restoreSnapshot(withLog, t);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.error.message).toMatch(/cmdlog line 1: negative zero \(-0\) at cmd\.v/);
    expect(await captureSnapshot(t, META)).toEqual(before);
    const cleanLog = await rewrite(bytes, -1, (b) => b, [KERNEL_CHUNKS.cmdlog, enc.encode('{"applyAt":1,"cmd":{"k":"go","v":0},"cseq":0}\n')]);
    expect((await restoreSnapshot(cleanLog, mini(ITEM_V1))).ok).toBe(true);
  });

  it('restore refuses an unsealed registry', async () => {
    const { bytes } = await sample();
    const t = mini(ITEM_V1);
    const r = await restoreSnapshot(bytes, { ...t, registry: new StoreRegistry() });
    expect(!r.ok && r.error.code).toBe('malformed');
  });

  it('restores recurring series created with every()', async () => {
    const k = mini(ITEM_V1);
    const h = k.scheduler.every(1_000 as Duration, 250 as Duration, eventKind(3), 9, 4);
    const bytes = await captureSnapshot(k, META);
    const t = mini(ITEM_V1);
    expect((await restoreSnapshot(bytes, t)).ok).toBe(true);
    expect(t.scheduler.isRecurring(h)).toBe(true);
    expect(t.scheduler.peekTime()).toBe(250);
    expect(t.scheduler.cancelRecurring(h)).toBe(true);
  });
});

describe('table and arena restore validation', () => {
  function segmentsOf(store: { forEachSegment(fn: (s: number, b: Uint8Array) => void): void }): Uint8Array[] {
    const out: Uint8Array[] = [];
    store.forEachSegment((_, b) => out.push(b.slice()));
    return out;
  }
  function u32(b: Uint8Array, at: number, v: number): Uint8Array {
    const out = b.slice();
    new DataView(out.buffer).setUint32(at * 4, v, true);
    return out;
  }

  it('tables: accepts their own segments, rejects impossible ones without changing', () => {
    const reg = new StoreRegistry();
    const t = reg.createTable(reg.registerDomain('d', 0), ITEM_V1, { maxRows: 8 });
    reg.seal();
    for (let i = 0; i < 4; i++) t.alloc();
    t.free(1 as never);
    t.free(3 as never);
    const segs = segmentsOf(t as never); // a, $meta, $gen, $live, $free
    const store = reg.stores()[0]?.store;
    if (store === undefined) throw new Error('no store');
    expect(() => store.prepareRestore(segs)).not.toThrow();
    const bad: [string, Uint8Array[]][] = [
      ['highWater > maxRows', [segs[0] as Uint8Array, u32(segs[1] as Uint8Array, 0, 9), ...segs.slice(2)]],
      ['data length', [new Uint8Array(3), ...segs.slice(1)]],
      ['free list duplicate', [...segs.slice(0, 4), new Uint8Array(Uint32Array.of(1, 1).buffer)]],
      ['free entry is live', [...segs.slice(0, 4), new Uint8Array(Uint32Array.of(1, 0).buffer)]],
      ['free entry out of range', [...segs.slice(0, 4), new Uint8Array(Uint32Array.of(1, 7).buffer)]],
      ['live count', [segs[0] as Uint8Array, segs[1] as Uint8Array, segs[2] as Uint8Array, Uint8Array.of(1, 1, 1, 0), segs[4] as Uint8Array]],
    ];
    const before = segmentsOf(t as never);
    for (const [what, s] of bad) expect(() => store.prepareRestore(s), what).toThrow(KernelError);
    expect(segmentsOf(t as never)).toEqual(before);
  });

  it('arenas: accepts their own segments, rejects impossible ones', () => {
    const reg = new StoreRegistry();
    const a = reg.createArena(reg.registerDomain('d', 0), 'blob', 'u32', { maxLength: 64 });
    reg.seal();
    const b0 = a.push([1, 2, 3]);
    a.push([4, 5]);
    a.push([6]);
    a.release(b0.offset, b0.length); // free range [0, 3) at the front
    const segs = segmentsOf(a as never); // data, $meta(top, blocks), $len
    const store = reg.stores()[0]?.store;
    if (store === undefined) throw new Error('no store');
    expect(() => store.prepareRestore(segs)).not.toThrow();
    const lens = (v: number[]) => new Uint8Array(Uint32Array.from(v).buffer);
    const bad: [string, Uint8Array[]][] = [
      ['top > maxLength', [segs[0] as Uint8Array, u32(segs[1] as Uint8Array, 0, 65), segs[2] as Uint8Array]],
      ['block count', [segs[0] as Uint8Array, u32(segs[1] as Uint8Array, 1, 3), segs[2] as Uint8Array]],
      ['free element not zero', [u32(segs[0] as Uint8Array, 1, 9), ...segs.slice(1)]],
      ['length inside a block', [segs[0] as Uint8Array, segs[1] as Uint8Array, lens([0, 0, 0, 2, 1, 1])]],
      ['block overruns top', [segs[0] as Uint8Array, segs[1] as Uint8Array, lens([0, 0, 0, 2, 0, 5])]],
      ['free range ends at top', [segs[0] as Uint8Array, segs[1] as Uint8Array, lens([0, 0, 0, 3, 0, 0])]],
      ['segment count', segs.slice(1)],
    ];
    for (const [what, s] of bad) expect(() => store.prepareRestore(s), what).toThrow(KernelError);
    store.prepareRestore(segs)();
    expect(a.checkInvariants()).toEqual([]);
    expect(a.push([7, 8, 9]).offset).toBe(0); // first fit uses the rebuilt free list
  });
});
