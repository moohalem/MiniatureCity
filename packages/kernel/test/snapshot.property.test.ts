/**
 * Snapshot properties (PHASE_0_PLAN T4.1, §6.2): container round trip and canonical form, fuzzing
 * at the container level (any mutation is rejected or harmless, never a throw) and at the state
 * level (CRC-valid but altered chunks are either refused with nothing changed, or installed exactly
 * and consistently), and save/load at random instants reproducing the uninterrupted run (SD-3).
 * Fuzz depth follows FC_NUM_RUNS (PR 1k, nightly 100k); the simulation property runs 1/400 of that.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  captureSnapshot,
  createSnapshotWriter,
  decodeSegments,
  encodeSegments,
  HOUR,
  MINUTE,
  readSnapshot,
  restoreSnapshot,
  storeChunkId,
  type SnapshotHeader,
  type SnapshotMeta,
  type StoreSegments,
} from '../src/index.js';
import { defaultLive, Scenario, type ScenarioConfig } from './support/snapshot-scenario.js';

const GLOBAL_RUNS = Number(process.env['FC_NUM_RUNS'] ?? '1000');
const SIM_RUNS = Math.max(25, Math.floor(GLOBAL_RUNS / 400));
/** Generous per-test budgets (coverage instrumentation and nightly depth make these slow). */
const FUZZ_TIMEOUT = Math.max(120_000, GLOBAL_RUNS * 20);
const SIM_TIMEOUT = Math.max(120_000, SIM_RUNS * 5_000);

const json = fc.jsonValue({ maxDepth: 4 }).map((v) => JSON.parse(JSON.stringify(v)) as SnapshotHeader['config']);
const header: fc.Arbitrary<SnapshotHeader> = fc.record({
  config: json,
  dataPacks: fc.array(fc.record({ id: fc.string({ minLength: 1, maxLength: 12 }), hash: fc.nat({ max: 0xffff_ffff }) }), { maxLength: 3 }),
  worldHash: fc.nat({ max: 0xffff_ffff }),
  now: fc.maxSafeNat(),
  microSteps: fc.maxSafeNat(),
  seed: fc.nat({ max: 0xffff_ffff }),
  stateHash: fc.nat({ max: 0xffff_ffff }),
});
const chunks = fc.uniqueArray(fc.tuple(fc.nat({ max: 0xffff_ffff }), fc.nat({ max: 0xffff }), fc.uint8Array({ maxLength: 200 })), {
  selector: (c) => c[0],
  maxLength: 6,
});

async function encode(h: SnapshotHeader, cs: readonly [number, number, Uint8Array][], codec: 'none' | 'deflate' = 'none') {
  const w = createSnapshotWriter();
  w.header(h);
  for (const [id, v, b] of cs) w.chunk(id, v, b);
  return w.finish(codec);
}

describe('container', () => {
  it('round-trips any header and chunks; output does not depend on chunk order', async () => {
    await fc.assert(
      fc.asyncProperty(header, chunks, fc.boolean(), async (h, cs, deflate) => {
        const bytes = await encode(h, cs, deflate ? 'deflate' : 'none');
        const r = await readSnapshot(bytes);
        expect(r.ok).toBe(true);
        if (!r.ok) return;
        expect(r.value.header).toEqual(h);
        expect(r.value.chunkIds).toEqual(cs.map((c) => c[0]).sort((a, b) => a - b));
        for (const [id, v, b] of cs) expect(r.value.chunk(id)).toEqual({ schemaVersion: v, bytes: b });
        if (!deflate) expect(await encode(h, [...cs].reverse())).toEqual(bytes);
      }),
      { numRuns: Math.max(100, Math.floor(GLOBAL_RUNS / 10)) },
    );
  }, FUZZ_TIMEOUT);

  it('fuzz: any mutation of a valid file is rejected (or is a no-op); nothing throws', async () => {
    const base = await encode(
      { config: { a: 1 }, dataPacks: [], worldHash: 0, now: 5, microSteps: 0, seed: 1, stateHash: 2 },
      [[1, 1, Uint8Array.from({ length: 64 }, (_, i) => i)], [70_000, 3, Uint8Array.of(9, 8, 7)]],
    );
    const mutation = fc.oneof(
      fc.record({ k: fc.constant('set' as const), at: fc.nat({ max: base.length - 1 }), v: fc.nat({ max: 255 }) }),
      fc.record({ k: fc.constant('cut' as const), at: fc.nat({ max: base.length - 1 }) }),
      fc.record({ k: fc.constant('insert' as const), at: fc.nat({ max: base.length }), v: fc.uint8Array({ minLength: 1, maxLength: 8 }) }),
      fc.record({ k: fc.constant('delete' as const), at: fc.nat({ max: base.length - 1 }), n: fc.integer({ min: 1, max: 8 }) }),
      fc.record({ k: fc.constant('u32' as const), at: fc.nat({ max: base.length - 4 }), v: fc.nat({ max: 0xffff_ffff }) }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(mutation, { minLength: 1, maxLength: 3 }), async (ms) => {
        let b = base.slice();
        for (const m of ms) {
          if (m.k === 'set') b[Math.min(m.at, b.length - 1)] = m.v;
          else if (m.k === 'cut') b = b.slice(0, Math.min(m.at, b.length));
          else if (m.k === 'insert') b = Uint8Array.from([...b.subarray(0, m.at), ...m.v, ...b.subarray(m.at)]);
          else if (m.k === 'delete') b = Uint8Array.from([...b.subarray(0, m.at), ...b.subarray(m.at + m.n)]);
          else if (m.at + 4 <= b.length) new DataView(b.buffer).setUint32(m.at, m.v, true);
        }
        const r = await readSnapshot(b);
        if (r.ok) expect(b).toEqual(base);
        else expect(r.error.code).not.toBe('internal');
      }),
    );
  }, FUZZ_TIMEOUT);
});

const META: SnapshotMeta = { config: null, dataPacks: [], worldHash: 0, seed: 0, stateHash: 0 };

/**
 * `loaded` as restore keeps it: every NaN in the store's f64 data is the canonical one (Phase 1
 * PR 0). All other bytes, and chunks that hold no store, stay as they are.
 */
function withCanonicalNaNs(loaded: Uint8Array, store: StoreSegments | undefined): Uint8Array {
  if (store === undefined) return loaded;
  const out = loaded.slice();
  const segments = decodeSegments(out); // views into `out`
  const skip = (): void => undefined;
  store.forEachSegment(skip, (s) => {
    const seg = segments[s] as Uint8Array;
    const view = new DataView(seg.buffer, seg.byteOffset, seg.byteLength);
    for (let o = 0; o < seg.length; o += 8) if (Number.isNaN(view.getFloat64(o, true))) view.setBigUint64(o, 0x7ff8000000000000n, true);
  });
  return out;
}

const storeOf = (t: Scenario, chunk: number): StoreSegments | undefined =>
  t.registry.stores().find((r) => storeChunkId(r.domainId, r.storeId) === chunk)?.store;

describe('state', () => {
  it('the fuzz comparison accepts canonical NaNs in f64 data only', () => {
    const t = new Scenario({ seed: 3, agents: 4, live: [] });
    const changed: string[] = [];
    for (const { store } of t.registry.stores()) {
      // NaN bit patterns in every segment: only the f64 columns may change.
      const loaded = encodeSegments(store);
      for (const seg of decodeSegments(loaded)) seg.fill(0xff);
      decodeSegments(withCanonicalNaNs(loaded, store)).forEach((seg, i) => {
        if (seg.some((b) => b !== 0xff)) changed.push(`${store.name}.${store.segmentNames[i]}`);
      });
    }
    expect(changed).toEqual(['counter.weight', 'agent.energy']);
    const other = new Uint8Array(16).fill(0xff);
    expect(withCanonicalNaNs(other, undefined)).toEqual(new Uint8Array(16).fill(0xff));
  });

  it('fuzz: altered but CRC-valid chunks are refused with nothing changed, or installed exactly', async () => {
    const cfg: ScenarioConfig = { seed: 3, agents: 12, live: defaultLive(10, 20 * MINUTE, 3) };
    const src = new Scenario(cfg);
    src.runUntil(20 * MINUTE);
    const parsed = await readSnapshot(await src.capture());
    if (!parsed.ok) throw new Error(parsed.error.message);
    const ids = parsed.value.chunkIds;
    const outcomes = new Map<string, number>();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ids),
        fc.array(fc.tuple(fc.nat(), fc.nat({ max: 255 })), { minLength: 1, maxLength: 4 }),
        fc.boolean(),
        async (id, edits, init) => {
          const w = createSnapshotWriter();
          w.header(parsed.value.header);
          for (const c of ids) {
            const ch = parsed.value.chunk(c);
            if (ch === undefined) continue;
            let b = ch.bytes;
            if (c === id && b.length > 0) {
              b = b.slice();
              for (const [at, v] of edits) b[at % b.length] = v;
            }
            w.chunk(c, ch.schemaVersion, b);
          }
          const bytes = await w.finish();
          const t = new Scenario({ ...cfg, live: [] }, init);
          if (init) t.runUntil(5 * MINUTE);
          const before = await captureSnapshot(t, META);
          const r = await restoreSnapshot(bytes, t);
          const key = r.ok ? 'ok' : r.error.code;
          outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
          if (!r.ok) {
            expect(r.error.code).not.toBe('internal');
            expect(await captureSnapshot(t, META)).toEqual(before);
            return;
          }
          // Installed: consistent, and capturing gives back exactly the chunks that were loaded.
          expect(t.agents.checkInvariants()).toEqual([]);
          expect(t.counters.checkInvariants()).toEqual([]);
          expect(t.trail.checkInvariants()).toEqual([]);
          const again = await readSnapshot(await captureSnapshot(t, META));
          const loaded = await readSnapshot(bytes);
          if (!again.ok || !loaded.ok) throw new Error('re-read failed');
          for (const c of ids) {
            const got = again.value.chunk(c);
            const want = loaded.value.chunk(c);
            if (got === undefined || want === undefined) throw new Error(`chunk ${c} is missing`);
            expect(got).toEqual({ ...want, bytes: withCanonicalNaNs(want.bytes, storeOf(t, c)) });
          }
        },
      ),
      // Found by a random run: edits that turn an f64 cell into a non-canonical NaN.
      { examples: [[131072, [[1935639605, 255], [13, 0]], false]] },
    );
    expect(outcomes.get('malformed') ?? 0).toBeGreaterThan(0);
    expect(outcomes.get('ok') ?? 0).toBeGreaterThan(0);
  }, FUZZ_TIMEOUT);

  it('save at a random instant, load into a fresh simulation, continue: identical to uninterrupted (SD-3)', async () => {
    const END = 30 * MINUTE;
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: 0xffff_ffff }),
        fc.integer({ min: 5, max: 20 }),
        fc.constantFrom(0, 1_000, HOUR),
        fc.integer({ min: 0, max: END }),
        fc.boolean(),
        async (seed, agents, farBucket, at, deflate) => {
          const cfg: ScenarioConfig = { seed, agents, farBucket, live: defaultLive(15, END, seed) };
          const ref = new Scenario(cfg);
          ref.runUntil(END);
          const a = new Scenario(cfg);
          a.runUntil(at);
          const { scenario: b, result } = await Scenario.restore(cfg, await a.capture(deflate ? 'deflate' : 'none'));
          expect(result.ok).toBe(true);
          b.setLive(a.remainingLive());
          b.runUntil(END);
          expect(b.checkpoints).toEqual(ref.checkpoints.filter((c) => c.time > a.clock.now));
          expect(b.stateHash()).toBe(ref.stateHash());
          expect(b.commands.applied).toBe(ref.commands.applied);
        },
      ),
      { numRuns: SIM_RUNS },
    );
  }, SIM_TIMEOUT);
});
