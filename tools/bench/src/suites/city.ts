/**
 * The benches of the city, with its 100 people (gate G1s, PHASE_1_COMPLETION PF1 and PF3), and of generated
 * cities with 1,000 and 10,000 (A2-5 and A2-6 of the roadmap). They use seed 1, so the state after a day is
 * the one that the tests of sim-host and headless expect.
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { DAY, HOUR, MINUTE, simTime } from '@cityscape/kernel';
import { createSimulation, loadCity, restoreSimulation, type DomainModule, type Simulation } from '@cityscape/sim-host';
import type { Bench, Facts } from '../harness.js';
import { quantile } from '../stats.js';

/** Built, this module is one directory deeper. */
const packText = (id: string): string => readFileSync(new URL(`${import.meta.url.includes('/dist/') ? '../' : ''}../../../../packs/${id}/pack.json`, import.meta.url), 'utf8');
const load = () => loadCity(packText('core'), 1);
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

export const CHARACTERS = ['grid-city', 'old-town', 'garden-suburb'] as const;
type Character = (typeof CHARACTERS)[number];
const loadGenerated = (character: Character, size: 'town' | 'city') => loadCity(packText('core'), 1, { packText: packText('cities'), character, size });
/** A day of a city takes long, and the owner waits for it. */
const FEW = { warmup: 1, iterations: 3 };

const townBench = (character: Character): Bench<null> => ({
  name: `a2-town-${character}`,
  description: `a generated ${character} with 1,000 people, one game day headless`,
  atMost: FEW,
  setup: () => null,
  sample(_s, t) {
    const { config, modules, simulation } = loadGenerated(character, 'town');
    const sim = createSimulation(config, modules(), simulation);
    t.time('advance', () => sim.advanceTo(simTime(DAY)));
    return { facts: facts(sim) };
  },
});

/** What this process holds, in MB. One collection can leave some garbage behind. */
async function memoryInUse(): Promise<number> {
  for (let i = 0; i < 5; i++) {
    (globalThis as { gc?: () => void }).gc?.();
    await new Promise((r) => setImmediate(r));
  }
  const { heapUsed, external } = process.memoryUsage();
  return Math.round((heapUsed + external) / 1e5) / 10;
}

const generatedCityBench = (character: Character): Bench<null> => ({
  name: `a2-city-${character}`,
  description: `a generated ${character} with 10,000 people: creating the run (\`world\` is the part for streets and buildings), one game day, the memory after it, save and load`,
  atMost: FEW,
  setup: () => null,
  async sample(_s, t) {
    let [before, worldIsThere] = [0, 0];
    const sim = t.time('create', () => {
      const { config, modules, simulation } = loadGenerated(character, 'city');
      const [first, ...others] = modules() as [DomainModule, ...DomainModule[]];
      // The host builds the world before the first domain registers.
      const stopwatch: DomainModule = { ...first, register: (ctx) => ((worldIsThere = performance.now()), first.register(ctx)) };
      before = performance.now();
      return createSimulation(config, [stopwatch, ...others], simulation);
    });
    t.record('world', worldIsThere - before);
    t.time('advance', () => sim.advanceTo(simTime(DAY)));
    const memory = await memoryInUse();
    const bytes = await t.timeAsync('save', () => sim.save());
    const { config, modules, simulation } = loadGenerated(character, 'city');
    const loaded = await t.timeAsync('load', () => restoreSimulation(bytes, config, modules(), simulation));
    if (!loaded.ok) throw new Error(`a2-city-${character}: restore failed: ${loaded.error.message}`);
    if (loaded.value.stateHash().global !== sim.stateHash().global) throw new Error(`a2-city-${character}: restored state hash differs`);
    return { facts: facts(sim), info: { bytes: bytes.length }, memory };
  },
});

export const townBenches = CHARACTERS.map(townBench);
export const generatedCityBenches = CHARACTERS.map(generatedCityBench);
