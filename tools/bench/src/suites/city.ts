/**
 * The benches of the city, with its 100 people (gate G1s, PHASE_1_COMPLETION PF1 and PF3). They use
 * seed 1, so the state after a day is the one that `living-day.test.ts` of sim-host expects.
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { DAY, HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { createSimulation, loadCity, restoreSimulation, type DomainModule, type Simulation } from '@cityscape/sim-host';
import type { Bench, Facts } from '../harness.js';
import { quantile } from '../stats.js';

/** Built, this module is one directory deeper. */
const load = () => loadCity(readFileSync(new URL(`${import.meta.url.includes('/dist/') ? '../' : ''}../../../../packs/core/pack.json`, import.meta.url), 'utf8'), 1);
const hex = (h: number): string => (h >>> 0).toString(16).padStart(8, '0');

function start(wrap: (modules: DomainModule[]) => DomainModule[] = (modules) => modules): Simulation {
  const { config, modules, simulation } = load();
  return createSimulation(config, wrap(modules()), simulation);
}

const facts = (sim: Simulation): Facts => ({ worldHash: hex(sim.world!.hash), stateHash: hex(sim.stateHash().global), events: sim.telemetry().events });

const daysBench = (name: string, days: number): Bench<null> => ({
  name,
  description: `the city with 100 people, ${days} game day(s) headless`,
  setup: () => null,
  sample(_s, t) {
    const sim = start();
    t.time('advance', () => sim.advanceTo(simTime(days * DAY)));
    return { facts: facts(sim) };
  },
});

const snapshot: Bench<Simulation> = {
  name: 'g1s-snapshot-100',
  description: 'save and load the city on Monday at 08:10:23.456, with people on the bus',
  setup() {
    const sim = start();
    sim.advanceTo(simTime(8 * HOUR + 10 * MINUTE + 23_456));
    return sim;
  },
  async sample(sim, t) {
    const bytes = await t.timeAsync('save', () => sim.save());
    const { config, modules, simulation } = load();
    const loaded = await t.timeAsync('load', () => restoreSimulation(bytes, config, modules(), simulation));
    if (!loaded.ok) throw new Error(`g1s-snapshot-100: restore failed: ${loaded.error.message}`);
    if (loaded.value.stateHash().global !== sim.stateHash().global) throw new Error('g1s-snapshot-100: restored state hash differs');
    return { facts: facts(sim), info: { bytes: bytes.length } };
  },
};

/** `modules` with the time in ms of each wake-up of a citizen, and of all that it causes at once, added to `times`. */
const timed = (modules: DomainModule[], times: number[]): DomainModule[] =>
  modules.map((m) =>
    m.name !== 'citizens'
      ? m
      : {
          ...m,
          register: (ctx) =>
            m.register({
              ...ctx,
              events: (set, handler) =>
                ctx.events(set, (e) => {
                  const t0 = performance.now();
                  handler(e);
                  times.push(performance.now() - t0);
                }),
            }),
        },
  );

const decision: Bench<null> = {
  name: 'g1s-decision',
  description: 'every wake-up of a citizen in a week: deciding, and setting off or starting at once (target for p95: 40 µs)',
  setup: () => null,
  sample(_s, t) {
    const times: number[] = [];
    const sim = start((modules) => timed(modules, times));
    sim.advanceTo(simTime(7 * DAY));
    times.sort((a, b) => a - b);
    t.record('p50', quantile(times, 0.5));
    t.record('p95', quantile(times, 0.95));
    return { facts: { ...facts(sim), wakeUps: times.length } };
  },
};

export const cityBenches = [daysBench('g1s-day-100', 1), daysBench('g1s-week-100', 7), snapshot, decision];
