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
/** For the bench only: a city with 15,000 people and as many homes and workplaces for each of them. The release has to run it (PERFORMANCE_STRATEGY §10.2). */
export const MEDIUM = 'medium';
function withMedium(): string {
  type Row = { id?: string; size?: string };
  const pack = JSON.parse(packText('cities')) as { sections: { sizes: Row[]; transport: Row[] } };
  const { sizes, transport } = pack.sections;
  sizes.push({ ...sizes.find(({ id }) => id === 'city'), ...{ id: MEDIUM, width: 2450, people: 15_000 } });
  transport.push({ ...transport.find(({ size }) => size === 'city'), size: MEDIUM });
  return JSON.stringify(pack);
}
const loadGenerated = (character: Character, size: string, cities = size === MEDIUM ? withMedium() : packText('cities')) => loadCity(packText('core'), 1, { packText: cities, character, size });
export const loadMedium = (character: Character) => loadGenerated(character, MEDIUM);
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
export const generatedCityBench = (character: Character, size = 'city', days = 7, name = `g2-city-${character}`): Bench<null> => ({
  name,
  description: `a generated ${character} with ${size === MEDIUM ? '15,000' : '10,000'} people: creating the run (\`world\` is the part for streets and buildings), a game week with the average \`day\` and the \`slowestHour\`, every wake-up of a citizen (planning the day apart), the memory after it, save and load, how long it takes to ask for a drive and for the best way by bus and train, and the moment when the rain starts on the next morning`,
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
    let [slowest, last] = [0, started];
    for (let hour = 1; hour <= days * 24; hour++) {
      sim.advanceTo(simTime(hour * HOUR));
      const now = performance.now();
      [slowest, last] = [Math.max(slowest, now - last), now];
    }
    t.record('day', (last - started) / days);
    t.record('slowestHour', slowest);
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
    if (!loaded.ok) throw new Error(`${name}: restore failed: ${loaded.error.message}`);
    if (loaded.value.stateHash().global !== sim.stateHash().global) throw new Error(`${name}: restored state hash differs`);
    // The loaded run remembers no way yet, so this is the slow case.
    const { driveTime, options } = loaded.value.readPorts<{ driveTime(from: number, to: number): number; options(who: number, to: number): unknown }>('mobility');
    const { placeOf } = loaded.value.readPorts<{ placeOf(who: number): number | undefined }>('facilities');
    const places = sim.world!.facilityCount;
    const people = loaded.value.stores.table('citizen').count;
    const goal = (i: number): number => (i * 104_729 + 1) % places;
    const ask = (question: (i: number) => void): number[] =>
      Array.from({ length: 2000 }, (_, i) => {
        const t0 = performance.now();
        question(i);
        return performance.now() - t0;
      }).sort((a, b) => a - b);
    const drives = ask((i) => driveTime((i * 7919) % places, goal(i)));
    // `options` compares every way, so the ride is a part of this time.
    const rides = ask((i) => {
      const who = (i * 7919) % people;
      if (placeOf(who) !== undefined && placeOf(who) !== goal(i)) options(who, goal(i));
    });
    for (const [label, times] of [['drive', drives], ['ride', rides]] as const) {
      t.record(`${label}P50`, quantile(times, 0.5));
      t.record(`${label}P95`, quantile(times, 0.95));
    }
    // The next morning, when many are on their way.
    loaded.value.advanceTo(simTime(days * DAY + 7 * HOUR + 50 * MINUTE));
    loaded.value.submit({ k: 'setRain', raining: true });
    t.time('rainStarts', () => loaded.value.advanceTo(simTime(loaded.value.now + 1)));
    return { facts: { ...facts(sim), wakeUps: count, kbPerPerson: perPerson(sim) }, info: { bytes: bytes.length }, memory };
  },
  derive: (_m, f) => ({ perPerson: { value: f['kbPerPerson'] as number, unit: 'KB', better: 'lower' } }),
});

const OFFICE = (JSON.parse(packText('core')) as { sections: { facilityTypes: { id: string }[] } }).sections.facilityTypes.findIndex(({ id }) => id === 'office');

/** What the events of a city cost: 15 minutes from 14:00, once without and once with ten fire alarms and ten broken buses. All 20 last longer than that. */
export const eventsBench = (character: Character, size = 'city'): Bench<null> => ({
  name: `ev7-events-${character}`,
  description: `a generated ${character} with 10,000 people, 14:00 to 14:15: how much longer it takes with 20 events that are active all the time, for each second of the city`,
  atMost: FEW,
  setup: () => null,
  sample(_s, t) {
    const run = (events: boolean): number => {
      const { config, modules, simulation } = loadGenerated(character, size);
      const sim = createSimulation(config, modules(), simulation);
      sim.advanceTo(simTime(14 * HOUR));
      const world = sim.world!;
      const active = (): number => sim.readPorts<{ list(): { begins: number; ends: number }[] }>('cityevents').list().filter((e) => e.begins <= sim.now && e.ends > sim.now).length;
      if (events) {
        const offices = Array.from({ length: world.facilityCount }, (_, f) => f).filter((f) => world.facilityType(f) === OFFICE);
        for (const facility of offices.slice(0, 10)) sim.submit({ k: 'startEvent', type: 'fire-alarm', facility });
        // Some stops have no room for a broken bus, and there nothing happens.
        for (let line = 0; line < world.lineCount; line++)
          for (let stop = 2; world.lineKind(line) === 'bus' && stop < world.stopCount(line) - 2 && active() < 20; stop++) {
            sim.submit({ k: 'startEvent', type: 'bus-breakdown', line, stop });
            sim.advanceTo(simTime(sim.now + 1));
          }
      }
      const before = active();
      const [from, started] = [sim.now, performance.now()];
      sim.advanceTo(simTime(14 * HOUR + 15 * MINUTE));
      const took = performance.now() - started;
      if (events && (before !== 20 || active() !== 20)) throw new Error(`ev7-events-${character}: ${before} events at the beginning and ${active()} at the end, not 20`);
      return took / ((sim.now - from) / 1000);
    };
    const without = run(false);
    t.record('perSecond', Math.max(0, run(true) - without));
    return { facts: { active: 20 } };
  },
});

/** An old town with 50,000 people and the lines of a city. */
export function loadLarge(): ReturnType<typeof loadCity> {
  type Row = { id?: string; size?: string; bus?: { weekday: string[]; weekend: string[] } };
  const pack = JSON.parse(packText('cities')) as { sections: { characters: Row[]; sizes: Row[]; transport: Row[] } };
  const { characters, sizes, transport } = pack.sections;
  sizes.push({ ...sizes.find(({ id }) => id === 'city'), ...{ id: 'large', width: 4500, people: 50_000 } });
  const lines = transport.find(({ size }) => size === 'city')!;
  // A bus needs more than an hour and a half from end to end here, and has to arrive before midnight.
  const upTo = (hours: string[]): string[] => [hours[0]!, '21:00'];
  transport.push({ ...lines, size: 'large', bus: { ...lines.bus!, weekday: upTo(lines.bus!.weekday), weekend: upTo(lines.bus!.weekend) } });
  // The main street has not five times as many lots.
  Object.assign(characters.find(({ id }) => id === 'old-town')!, { mainStreet: 15 });
  return loadGenerated('old-town', 'large', JSON.stringify(pack));
}

/** The bench of the city with 50,000 people. */
export const LARGE = 'g2-day-50000';

/** For information only: no city of the data packs has 50,000 people, and their limit is that of gate G8. */
const largeBench: Bench<null> = {
  name: LARGE,
  description: 'a generated old town with 50,000 people, which no data pack has: creating the run, and one game day',
  atMost: ONCE,
  fresh: true,
  setup: () => null,
  sample(_s, t) {
    const sim = t.time('create', () => {
      const { config, modules, simulation } = loadLarge();
      return createSimulation(config, modules(), simulation);
    });
    t.time('advance', () => sim.advanceTo(simTime(DAY)));
    return { facts: facts(sim) };
  },
};

export const townBenches = CHARACTERS.map(townBench);
export const generatedCityBenches = [...CHARACTERS.map((character) => generatedCityBench(character)), ...CHARACTERS.map((character) => generatedCityBench(character, MEDIUM, 7, `m15-city-${character}`)), ...CHARACTERS.map((character) => eventsBench(character)), largeBench];
