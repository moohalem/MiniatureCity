/** People in generated cities (Phase 2 PR 5): everybody has a place, and a town lives through a Monday. */
import { readFileSync } from 'node:fs';
import type { CitizensPorts } from '@cityscape/citizens';
import type { FacilitiesPorts } from '@cityscape/facilities';
import { DAY, HOUR, simTime, unwrap } from '@cityscape/kernel';
import { describe, expect, it } from 'vitest';
import { createSimulation, loadCity, restoreSimulation, type Simulation, type SimulationOptions } from '../src/index.js';
import { clock, CORE_TEXT } from './city-support.js';

/** Generous: coverage instrumentation makes everything several times slower. */
const SLOW = 180_000;
const CITIES_TEXT = readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8');
/** The state after Monday, with seed 1. A PR that changes it on purpose says so. */
const TOWNS = [['grid-city', 'da850fe0'], ['old-town', 'c0fd5d75'], ['garden-suburb', 'f41911dc']] as const;

const run = (character: string) => loadCity(CORE_TEXT, 1, { packText: CITIES_TEXT, character, size: 'town' });
const start = (character: string, more: SimulationOptions = {}): Simulation => {
  const { config, modules, simulation } = run(character);
  return createSimulation(config, modules(), { ...simulation, ...more });
};
/** What each citizen does, and where. */
const people = (sim: Simulation) => {
  const citizens = sim.readPorts<CitizensPorts['read']>('citizens');
  const { placeOf } = sim.readPorts<FacilitiesPorts['read']>('facilities');
  return Array.from({ length: citizens.count() }, (_, c) => ({ c, ...citizens.describe(c), place: placeOf(c) }));
};

// Cities of 10,000 are in the tests of the command line, which run them without the slow coverage.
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
      expect(all.filter(({ activity, hunger }) => activity !== 'sleep' && hunger < 10)).toEqual([]);
      if (hour === 11) expect(all.filter(({ duty, place }) => duty !== undefined && place !== duty)).toEqual([]);
    }
    expect(sim.stateHash().global.toString(16).padStart(8, '0')).toBe(golden);

    const { config, modules, simulation } = run(character);
    const rest = unwrap(await restoreSimulation(bytes!, config, modules(), simulation));
    rest.advanceTo(simTime(DAY));
    expect(rest.stateHash()).toEqual(sim.stateHash());
  }, SLOW);
});
