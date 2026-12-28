/** A generated city, an old town with 1,000 people if nothing else is asked for, for tests that look at their tables. */
import { readFileSync } from 'node:fs';
import type { CitizensPorts } from '@cityscape/citizens';
import type { FacilitiesPorts } from '@cityscape/facilities';
import { createSimulation, loadCity, type Simulation } from '../src/index.js';
import { CORE_TEXT } from './city-support.js';

/** Generous: coverage instrumentation makes everything several times slower. */
export const SLOW = 240_000;
export const CITIES_TEXT = readFileSync(new URL('../../../packs/cities/pack.json', import.meta.url), 'utf8');
export const load = (core = CORE_TEXT, packText = CITIES_TEXT, character = 'old-town', seed = 1, size = 'town') => loadCity(core, seed, { packText, character, size });
/** The town of a grid city where every car stands at its building. */
export const withoutCarParks = (core = CORE_TEXT) => load(core, CITIES_TEXT.replace(/"carParks": \d+/g, '"carParks": 0'), 'grid-city');
export const start = (...texts: Parameters<typeof load>): Simulation => {
  const { config, modules, simulation } = load(...texts);
  return createSimulation(config, modules(), { ...simulation, audit: 'off', invariants: { everyMinutes: 60, onViolation: 'throw' } });
};
export const citizensOf = (sim: Simulation) => sim.readPorts<CitizensPorts['read']>('citizens');
export const facilitiesOf = (sim: Simulation) => sim.readPorts<FacilitiesPorts['read']>('facilities');
export const cells = (sim: Simulation, table: string, column: string) => sim.stores.table(table).col(column as never) as { get(row: number): number };
