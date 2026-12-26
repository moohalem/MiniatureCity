/** People in generated cities: everybody has a place, a town lives through a Monday (Phase 2 step 5), and through a week with a holiday (Phase 3 step 1). */
import { readFileSync } from 'node:fs';
import type { CitizensPorts } from '@cityscape/citizens';
import type { EconomyPorts } from '@cityscape/economy';
import type { FacilitiesPorts } from '@cityscape/facilities';
import { DAY, HOUR, MINUTE, simTime, unwrap } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { createSimulation, loadCity, restoreSimulation, type Simulation, type SimulationOptions } from '../src/index.js';
import { clock, CORE_TEXT, kindOfDay, loadCore, openMinutes } from './city-support.js';
import { msOfDay } from './people-support.js';

/** Generous: coverage instrumentation makes everything several times slower. */
const SLOW = 180_000;
const CITIES_TEXT = readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8');
/** The state after Monday, with seed 1. A PR that changes it on purpose says so. */
const TOWNS = [['grid-city', '019441b7'], ['old-town', '17d72675'], ['garden-suburb', '9802f239']] as const;

const run = (character: string) => loadCity(CORE_TEXT, 1, { packText: CITIES_TEXT, character, size: 'town' });
const start = (character: string, more: SimulationOptions = {}): Simulation => {
  const { config, modules, simulation } = run(character);
  return createSimulation(config, modules(), { ...simulation, ...more });
};
const { facilityTypes, dayTemplates } = loadCore().sections;
/** What each citizen does, and where; and when they work or learn. */
const people = (sim: Simulation) => {
  const citizens = sim.readPorts<CitizensPorts['read']>('citizens');
  const { placeOf } = sim.readPorts<FacilitiesPorts['read']>('facilities');
  const { positionOf } = sim.readPorts<EconomyPorts['read']>('economy');
  return Array.from({ length: citizens.count() }, (_, c) => {
    const job = positionOf(c);
    const shift = job && dayTemplates.work[facilityTypes[sim.world!.facilityType(job.facility)]!.id]![job.shift]!;
    const person = citizens.describe(c);
    return { c, ...person, place: placeOf(c), job, hours: shift ?? (person.stage === 'student' || person.stage === 'child' ? { days: 'weekday' as const, hours: dayTemplates.study } : undefined) };
  });
};
/** Is this moment, a time of a day, within their hours of today? */
const onDuty = (hours: ReturnType<typeof people>[number]['hours'], day: number, time: number): boolean =>
  hours?.days === kindOfDay(day) && time >= msOfDay(hours.hours[0]) && time < msOfDay(hours.hours[1]);

it('there is a job for everybody in 120 towns, also for the second parent', () => {
  // Without a job for somebody, `load` or the start throws. The seeds are some for which that happened.
  for (const [character, first] of [['grid-city', 13], ['old-town', 32], ['garden-suburb', 30]] as const) {
    for (let seed = first; seed < first + 40; seed++) {
      const { config, modules, simulation } = loadCity(CORE_TEXT, seed, { packText: CITIES_TEXT, character, size: 'town' });
      createSimulation(config, modules(), { ...simulation, audit: 'off' });
    }
  }
}, SLOW);

// Cities of 10,000 are in `week.test.ts`.
it.each(TOWNS)('everybody in the town of a %s has a home, and work or a school if they need it', (character) => {
  const all = people(start(character));
  expect(all).toHaveLength(1000);
  // They begin in bed.
  expect(all.filter(({ place, home, activity }) => place !== home || activity !== 'sleep')).toEqual([]);
  expect(all.filter(({ stage, duty }) => (duty === undefined) !== (stage === 'retiree'))).toEqual([]);
}, SLOW);

describe.each(TOWNS)('a Monday in the town of a %s', (character, golden) => {
  it('goes as it should, also after a save on the way to work', async () => {
    const sim = start(character, { audit: 'off', invariants: { everyMinutes: 10, onViolation: 'throw' } });
    let bytes: Uint8Array | undefined;
    for (let hour = 1; hour <= 24; hour++) {
      if (hour === 9) {
        sim.advanceTo(simTime(clock(0, 8, 10) + 23_456));
        bytes = await sim.save();
      }
      sim.advanceTo(simTime(hour * HOUR));
      const all = people(sim);
      expect(all.filter(({ activity, hunger }) => activity !== 'sleep' && hunger < 10).length).toBeLessThanOrEqual(all.length / 100);
      if (hour === 11) expect(all.filter(({ hours, duty, place }) => onDuty(hours, 0, 11 * HOUR) && place !== duty)).toEqual([]);
    }
    expect(sim.stateHash().global.toString(16).padStart(8, '0')).toBe(golden);

    const { config, modules, simulation } = run(character);
    const rest = unwrap(await restoreSimulation(bytes!, config, modules(), simulation));
    rest.advanceTo(simTime(DAY));
    expect(rest.stateHash()).toEqual(sim.stateHash());
  }, SLOW);
});

it.each(TOWNS)('a week in the town of a %s: every business opens on each of its days, and never before its staff is there', (character) => {
  const sim = start(character, { audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } });
  const { isOpen, occupancy } = sim.readPorts<FacilitiesPorts['read']>('facilities');
  const { world } = sim;
  const businesses = Array.from({ length: world!.facilityCount }, (_, f) => f).filter((f) => world!.capacity(f, 'staff') > 0);
  const all = people(sim);
  // Somebody has each shift.
  for (const f of businesses) {
    const shifts = dayTemplates.work[facilityTypes[world!.facilityType(f)]!.id]!;
    expect(new Set(all.flatMap(({ job }) => (job?.facility === f ? [job.shift] : []))).size).toBe(shifts.length);
  }
  expect(all.filter(({ stage, job }) => (stage === 'adult') !== (job !== undefined))).toEqual([]);

  const hours = facilityTypes.map((t) => openMinutes(t.hours));
  /** `day,facility` for each day on which it was open, and `day,citizen` for each day of work or school. */
  const [opened, present] = [new Set<string>(), new Set<string>()];
  const wasOpen = businesses.map(() => false);
  let [duties, late] = [0, 0];
  const starts = new Set(all.flatMap((p) => (p.hours ? [msOfDay(p.hours.hours[0]) / MINUTE + 5] : [])));
  for (let minute = 0; minute < 7 * 1440; minute++) {
    sim.advanceTo(simTime(minute * MINUTE));
    const day = Math.floor(minute / 1440);
    businesses.forEach((f, i) => {
      const [open, before] = [isOpen(f), wasOpen[i]!];
      wasOpen[i] = open;
      if (open) opened.add(`${day},${f}`);
      // It opens during its hours, with staff inside, and does not close before they end.
      const within = hours[world!.facilityType(f)]![minute]!;
      if (open && !within) throw new Error(`facility ${f} is open at minute ${minute}`);
      if (open && !before && occupancy(f, 'staff') === 0) throw new Error(`facility ${f} opened without staff at minute ${minute}`);
      if (!open && before && within) throw new Error(`facility ${f} closed early at minute ${minute}`);
    });
    if (minute % 30 === 0) for (const { c, activity } of people(sim)) if (activity === 'work' || activity === 'study') present.add(`${day},${c}`);
    if (minute % 60 === 0) expect(people(sim).filter(({ activity, hunger }) => activity !== 'sleep' && hunger < 10).length).toBeLessThanOrEqual(all.length / 100);
    // Five minutes after the start of a shift, everybody is there.
    if (starts.has(minute % 1440)) {
      const expected = people(sim).filter(({ hours: h }) => h?.days === kindOfDay(day) && msOfDay(h.hours[0]) + 5 * MINUTE === (minute % 1440) * MINUTE);
      duties += expected.length;
      late += expected.filter(({ place, duty }) => place !== duty).length;
    }
  }
  const days = [0, 1, 2, 3, 4, 5, 6];
  // People go out only if they are back in time. Those who are missing eat before a shift in the afternoon.
  expect(late).toBeLessThan(duties / 40);
  const expected = days.flatMap((day) => businesses.filter((f) => hours[world!.facilityType(f)]!.slice(day * 1440, (day + 1) * 1440).includes(true)).map((f) => `${day},${f}`));
  expect([...opened].sort()).toEqual(expected.sort());
  // Offices and schools are closed on the holiday, on day 3.
  expect(expected.filter((x) => x.startsWith('3,')).length).toBeLessThan(businesses.length);
  // Nobody misses work or school, and nobody comes on another day.
  expect([...present].sort()).toEqual(days.flatMap((day) => all.filter((p) => p.hours?.days === kindOfDay(day)).map(({ c }) => `${day},${c}`)).sort());
}, SLOW);
