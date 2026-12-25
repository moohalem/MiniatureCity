/**
 * The G0 suite (PHASE_0_PLAN §7.1, PERFORMANCE §12 G0) and its CI smoke subset. Sizes are
 * parameters so the smoke suite runs the same code on smaller inputs. The benches of the city come
 * after them, and are the same in both suites.
 */
import { createScheduler, DAY, eventKind, hash4, rand, rand53, SimClock, simTime, streamId, type SimTime } from '@cityscape/kernel';
import { createSimulation, defaultSimConfig, restoreSimulation, type Simulation } from '@cityscape/sim-host';
import { createToyRun } from '@cityscape/testkit';
import type { Bench, Derived, Facts } from '../harness.js';
import { cityBenches, generatedCityBenches, townBenches } from './city.js';
import { createChainDomain, createWideDomain, wideRawBytes } from './fixtures.js';

export interface G0Sizes {
  /** Events scheduled and drained by `sched-1e6`. */
  readonly schedEvents: number;
  /** Sparse events advanced over by `advance-sparse` and `advance-equivalence-cost`. */
  readonly sparseEvents: number;
  /** Rows of the wide stores (`snapshot-50k`, `hash-50k`). */
  readonly rows: number;
  /** Draws per function in `rng-throughput`. */
  readonly draws: number;
  readonly toyAgents: number;
  readonly toyMinutes: number;
}

export const G0_SIZES: G0Sizes = { schedEvents: 1_000_000, sparseEvents: 1_000_000, rows: 50_000, draws: 10_000_000, toyAgents: 10_000, toyMinutes: 24 * 60 };
export const SMOKE_SIZES: G0Sizes = { schedEvents: 100_000, sparseEvents: 100_000, rows: 5_000, draws: 1_000_000, toyAgents: 1_000, toyMinutes: 60 };

const SEED = 42;
// ms between sparse events: about ten 100 ms grid points between two events, never on the grid
// phase twice in a row, so a forced grid adds ~10 instants per event.
const SPARSE_GAP = 1009;
const S_SCHED = streamId(0x5c_4e);
const hex = (h: number): string => (h >>> 0).toString(16).padStart(8, '0');
const d = (value: number, unit: string, better: Derived['better']): Derived => ({ value: Number(value.toPrecision(6)), unit, better });

/** `sched-1e6`: schedule n events at random times over one game day (every 10th duplicates the previous time), drain all. */
export function schedBench(n: number): Bench<Float64Array> {
  return {
    name: 'sched-1e6',
    description: `schedule ${n} events (random times over 1 game day, 10% duplicates), drain all`,
    setup() {
      const times = new Float64Array(n);
      for (let i = 0; i < n; i++) times[i] = i % 10 === 9 ? (times[i - 1] as number) : Math.floor(rand(SEED, S_SCHED, i, 0) * DAY);
      return times;
    },
    sample(times, t) {
      const clock = new SimClock();
      const s = createScheduler(clock);
      const K = eventKind(1);
      let count = 0;
      let check = 0;
      t.time('total', () => {
        for (let i = 0; i < n; i++) s.schedule(times[i] as SimTime, K, i);
        for (;;) {
          const next = s.peekTime();
          if (next === Infinity) break;
          clock.advanceTo(next as SimTime);
          count += s.drainAt(next as SimTime, (e) => {
            check = hash4(check, e.target, e.time, 0);
          });
        }
      });
      return { facts: { drained: count, orderHash: hex(check) } };
    },
    derive: (m) => ({ perEventNs: d(((m['total'] ?? 0) * 1e6) / n, 'ns/event', 'lower') }),
  };
}

function sparseBench(name: string, n: number, forceGrid: boolean): Bench<null> {
  return {
    name,
    description: forceGrid
      ? `${n} sparse no-op events ${SPARSE_GAP} ms apart with a forced 100 ms grid (the cost the next-event loop avoids; reported only)`
      : `advanceTo over ${n} sparse no-op events ${SPARSE_GAP} ms apart, micro inactive`,
    setup: () => null,
    sample(_s, t) {
      const chain = createChainDomain(n, SPARSE_GAP);
      const sim = createSimulation(defaultSimConfig(SEED), [chain], forceGrid ? { forceGrid: true } : {});
      const end = simTime(n * SPARSE_GAP);
      t.time('advance', () => sim.advanceTo(end));
      const tm = sim.telemetry();
      if (chain.fired() !== n) throw new Error(`${name}: ${chain.fired()} of ${n} events fired`);
      return { facts: { instants: tm.instants, events: tm.events, microSteps: tm.microSteps, stateHash: hex(sim.stateHash().global) } };
    },
    derive: (m, f) => ({
      perInstantUs: d(((m['advance'] ?? 0) * 1000) / (f['instants'] as number), 'µs/instant', 'lower'),
      perSparseEventUs: d(((m['advance'] ?? 0) * 1000) / n, 'µs/event', 'lower'),
    }),
  };
}

export const advanceSparseBench = (n: number): Bench<null> => sparseBench('advance-sparse', n, false);
/** A tenth of the events: the forced grid makes about ten times as many instants. */
export const advanceEquivalenceBench = (n: number): Bench<null> => sparseBench('advance-equivalence-cost', Math.max(1, Math.floor(n / 10)), true);

const wideSim = (rows: number): Simulation => createSimulation(defaultSimConfig(SEED, { wide: { rows } }), [createWideDomain(rows)]);

/** `snapshot-50k`: save and load the wide stores, deflate (the shipping codec) and uncompressed. */
export function snapshotBench(rows: number): Bench<Simulation> {
  return {
    name: 'snapshot-50k',
    description: `save and load synthetic stores sized like ${rows} citizens (${(wideRawBytes(rows) / 2 ** 20).toFixed(1)} MiB raw), deflate and uncompressed`,
    setup: () => wideSim(rows),
    async sample(sim, t) {
      const hash = sim.stateHash().global;
      const fresh = () => [createWideDomain(rows)];
      const deflate = await t.timeAsync('save', () => sim.save({ codec: 'deflate' }));
      const loaded = await t.timeAsync('load', () => restoreSimulation(deflate, sim.config, fresh()));
      const raw = await t.timeAsync('saveRaw', () => sim.save({ codec: 'none' }));
      const loadedRaw = await t.timeAsync('loadRaw', () => restoreSimulation(raw, sim.config, fresh()));
      if (!loaded.ok || !loadedRaw.ok) throw new Error(`snapshot-50k: restore failed: ${loaded.ok ? '' : loaded.error.message}${loadedRaw.ok ? '' : loadedRaw.error.message}`);
      if (loaded.value.stateHash().global !== hash || loadedRaw.value.stateHash().global !== hash) throw new Error('snapshot-50k: restored state hash differs');
      return { facts: { stateHash: hex(hash), rawBytes: raw.length }, info: { deflateBytes: deflate.length, rawBytes: raw.length } };
    },
  };
}

/** `hash-50k`: global state hash of the same stores. */
export function hashBench(rows: number): Bench<Simulation> {
  return {
    name: 'hash-50k',
    description: `global state hash of the ${rows}-row synthetic stores`,
    setup: () => wideSim(rows),
    sample(sim, t) {
      const h = t.time('hash', () => sim.stateHash().global);
      return { facts: { stateHash: hex(h) } };
    },
    derive: (m) => ({ mibPerSecond: d(wideRawBytes(rows) / 2 ** 20 / ((m['hash'] ?? 1) / 1000), 'MiB/s', 'higher') }),
  };
}

/** `rng-throughput`: `rand` and `rand53` draws per second. */
export function rngBench(n: number): Bench<null> {
  const S = streamId(0x7a_1d);
  return {
    name: 'rng-throughput',
    description: `${n} draws each of rand and rand53 (keyed, consecutive counters)`,
    setup: () => null,
    sample(_s, t) {
      let a = 0;
      let b = 0;
      t.time('rand', () => {
        for (let i = 0; i < n; i++) a += rand(SEED, S, i & 1023, i >>> 10);
      });
      t.time('rand53', () => {
        for (let i = 0; i < n; i++) b += rand53(SEED, S, i & 1023, i >>> 10);
      });
      return { facts: { sumRand: a, sumRand53: b } };
    },
    derive: (m) => ({
      randPerSecond: d(n / ((m['rand'] ?? 1) / 1000), 'draws/s', 'higher'),
      rand53PerSecond: d(n / ((m['rand53'] ?? 1) / 1000), 'draws/s', 'higher'),
    }),
  };
}

/** `toy-day`: the toy domain headless (10k agents, one game day in G0). */
export function toyBench(agents: number, minutes: number): Bench<null> {
  return {
    name: 'toy-day',
    description: `${agents} toy agents, ${minutes} game minutes headless`,
    setup: () => null,
    sample(_s, t) {
      const run = createToyRun({ seed: SEED, toy: { agents } });
      t.time('advance', () => run.sim.advanceTo(simTime(minutes * 60_000)));
      const tm = run.sim.telemetry();
      return { facts: { stateHash: hex(run.sim.stateHash().global), events: tm.events, messages: tm.messages, microSteps: tm.microSteps, instants: tm.instants } };
    },
    derive: (m) => ({ gameMsPerWallMs: d((minutes * 60_000) / (m['advance'] ?? 1), 'game ms/wall ms', 'higher') }),
  };
}

export type SuiteName = 'g0' | 'smoke';
export const SUITE_NAMES: readonly SuiteName[] = ['g0', 'smoke'];

export function suite(name: SuiteName): Bench<never>[] {
  const z = name === 'g0' ? G0_SIZES : SMOKE_SIZES;
  return [
    schedBench(z.schedEvents),
    advanceSparseBench(z.sparseEvents),
    advanceEquivalenceBench(z.sparseEvents),
    snapshotBench(z.rows),
    hashBench(z.rows),
    rngBench(z.draws),
    toyBench(z.toyAgents, z.toyMinutes),
    ...cityBenches,
    ...townBenches,
    // Too long for every PR.
    ...(name === 'g0' ? generatedCityBenches : []),
  ] as unknown as Bench<never>[];
}

export type { Facts };
