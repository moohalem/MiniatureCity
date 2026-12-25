/**
 * The benches of the city, with its 100 people (gate G1s, PHASE_1_COMPLETION PF1 and PF3), and of generated
 * cities with 1,000 (A2-5 of the roadmap), 10,000 and 50,000 people (gates G2 and G3, PHASE_3_PLAN §7 and PHASE_4_PLAN §7). They use seed 1, so the
 * state after a day or a week is the one that the tests of sim-host expect.
 */
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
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

/** `modules`, and `record` hears the time in ms of each wake-up of a citizen, and of all that it causes at once. Its `arg` says why they wake up. */
const timed = (modules: DomainModule[], record: (ms: number, arg: number) => void): DomainModule[] =>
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
                  record(performance.now() - t0, e.arg);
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
    const sim = start((modules) => timed(modules, (ms) => times.push(ms)));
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
const loadGenerated = (character: Character, size: string, cities = packText('cities')) => loadCity(packText('core'), 1, { packText: cities, character, size });
/** A day of a city takes long, and the owner waits for it. */
const FEW = { warmup: 1, iterations: 3 };

const townBench = (character: Character): Bench<null> => ({
  name: `a2-town-${character}`,
  description: `a generated ${character} with 1,000 people, one game day headless`,
  fresh: true,
  atMost: FEW,
  setup: () => null,
  sample(_s, t) {
    const { config, modules, simulation } = loadGenerated(character, 'town');
    const sim = createSimulation(config, modules(), simulation);
    t.time('advance', () => sim.advanceTo(simTime(DAY)));
    return { facts: facts(sim) };
  },
});

/** Why citizens wake up to plan their day, as in `citizens`. */
const PLAN = 0;

/** What this process holds, in MB. One collection can leave some garbage behind. */
async function memoryInUse(): Promise<number> {
  // A fresh process has no `gc` (see `Bench.fresh`), so that its times are not those of the slow case.
  setFlagsFromString('--expose-gc');
  const gc = runInNewContext('gc') as () => void;
  for (let i = 0; i < 5; i++) {
    gc();
    await new Promise((r) => setImmediate(r));
  }
  const { heapUsed, external } = process.memoryUsage();
  return Math.round((heapUsed + external) / 1e5) / 10;
}

/** What one person takes in the tables with a row for each citizen, and in that of the jobs, in KB. */
function perPerson(sim: Simulation): number {
  const bytes = { u8: 1, u16: 2, u32: 4, i32: 4, handle: 4, f64: 8 };
  const columns = ['citizen', 'outing', 'occupant', 'journey', 'car', 'position'].flatMap((name) => Object.values(sim.stores.table(name).schema.columns));
  return columns.reduce((sum, type) => sum + bytes[type], 0) / 1000;
}

/** One run in a fresh process, as on the page, where each city gets a new worker. */
const ONCE = { warmup: 0, iterations: 1 };

/** `size` and `days` are smaller in the tests. */
export const generatedCityBench = (character: Character, size = 'city', days = 7): Bench<null> => ({
  name: `g2-city-${character}`,
  description: `a generated ${character} with 10,000 people: creating the run (\`world\` is the part for streets and buildings), a game week with the average \`day\`, every wake-up of a citizen (planning the day apart), the memory after it, save and load, and how long it takes to ask for a drive`,
  atMost: ONCE,
  fresh: true,
  setup: () => null,
  async sample(_s, t) {
    let [before, worldIsThere] = [0, 0];
    let [plans, wakeUps]: number[][] = [[], []];
    const sim = t.time('create', () => {
      const { config, modules, simulation } = loadGenerated(character, size);
      const [first, ...others] = timed(modules(), (ms, arg) => (arg === PLAN ? plans! : wakeUps!).push(ms)) as [DomainModule, ...DomainModule[]];
      // The host builds the world before the first domain registers.
      const stopwatch: DomainModule = { ...first, register: (ctx) => ((worldIsThere = performance.now()), first.register(ctx)) };
      before = performance.now();
      return createSimulation(config, [stopwatch, ...others], simulation);
    });
    t.record('world', worldIsThere - before);
    const started = performance.now();
    sim.advanceTo(simTime(days * DAY));
    t.record('day', (performance.now() - started) / days);
    for (const [label, times] of [['plan', plans!], ['wakeUp', wakeUps!]] as const) {
      times.sort((a, b) => a - b);
      t.record(`${label}P50`, quantile(times, 0.5));
      t.record(`${label}P95`, quantile(times, 0.95));
    }
    const count = wakeUps!.length;
    [plans, wakeUps] = [[], []];
    const memory = await memoryInUse();
    const bytes = await t.timeAsync('save', () => sim.save());
    const { config, modules, simulation } = loadGenerated(character, size);
    const loaded = await t.timeAsync('load', () => restoreSimulation(bytes, config, modules(), simulation));
    if (!loaded.ok) throw new Error(`g2-city-${character}: restore failed: ${loaded.error.message}`);
    if (loaded.value.stateHash().global !== sim.stateHash().global) throw new Error(`g2-city-${character}: restored state hash differs`);
    // The loaded run remembers no way yet, so this is the slow case.
    const { driveTime } = loaded.value.readPorts<{ driveTime(from: number, to: number): number }>('mobility');
    const places = sim.world!.facilityCount;
    const drives = Array.from({ length: 2000 }, (_, i) => {
      const t0 = performance.now();
      driveTime((i * 7919) % places, (i * 104_729 + 1) % places);
      return performance.now() - t0;
    }).sort((a, b) => a - b);
    t.record('driveP50', quantile(drives, 0.5));
    t.record('driveP95', quantile(drives, 0.95));
    return { facts: { ...facts(sim), wakeUps: count, kbPerPerson: perPerson(sim) }, info: { bytes: bytes.length }, memory };
  },
  derive: (_m, f) => ({ perPerson: { value: f['kbPerPerson'] as number, unit: 'KB', better: 'lower' } }),
});

/** For information only: no city of the data packs has 50,000 people, and their limit is that of gate G8. */
const largeBench: Bench<null> = {
  name: 'g2-day-50000',
  description: 'a generated old town with 50,000 people, which no data pack has: creating the run, and one game day',
  atMost: ONCE,
  fresh: true,
  setup: () => null,
  sample(_s, t) {
    const pack = JSON.parse(packText('cities')) as { sections: { characters: { id: string }[]; sizes: unknown[] } };
    const { characters, sizes } = pack.sections;
    sizes.push({ id: 'large', width: 4500, people: 50_000 });
    // The main street has not five times as many lots.
    Object.assign(characters.find(({ id }) => id === 'old-town')!, { mainStreet: 15 });
    const sim = t.time('create', () => {
      const { config, modules, simulation } = loadGenerated('old-town', 'large', JSON.stringify(pack));
      return createSimulation(config, modules(), simulation);
    });
    t.time('advance', () => sim.advanceTo(simTime(DAY)));
    return { facts: facts(sim) };
  },
};

export const townBenches = CHARACTERS.map(townBench);
export const generatedCityBenches = [...CHARACTERS.map((character) => generatedCityBench(character)), largeBench];
