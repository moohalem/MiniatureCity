/** The city: its domains, and all that a run with the `core` pack needs. */
import { createCitizens } from '@cityscape/citizens';
import { createCityEvents, RANDOM_EVENTS } from '@cityscape/cityevents';
import type { DomainModule } from '@cityscape/contracts';
import { loadPack, type LoadedPack, type PackSchema, type SectionSchemas } from '@cityscape/data';
import { createEconomy } from '@cityscape/economy';
import { createFacilities } from '@cityscape/facilities';
import { KernelError } from '@cityscape/kernel';
import { createMobility } from '@cityscape/mobility';
import { GENERATOR_VERSION } from '@cityscape/worldgen';
import { cityQueries } from './city-queries.js';
import { defaultSimConfig } from './config.js';
import type { WorkerHostOptions } from './worker-host.js';
import { citiesPackSchema, corePackSchema } from './world.js';

/** The domains of a city run, in construction order. Modules serve one simulation, so call it for each. */
export function createCityModules(): DomainModule[] {
  return [createCityEvents(), createFacilities(), createEconomy(), createMobility(), createCitizens()];
}

/** A generated city, from the text of the `cities` pack. */
export interface CityChoice {
  readonly packText: string;
  readonly character: string;
  readonly size: string;
}

const load = <S extends SectionSchemas>(name: string, text: string, schema: PackSchema<S>): LoadedPack<S> => {
  const pack = loadPack(text, schema);
  if (!pack.ok) throw new KernelError('range', `${name} pack: ${JSON.stringify(pack.error)}`);
  return pack.value;
};

/**
 * A run of the city from the text of the `core` pack, for `startWorker` or `createSimulation`. It starts on a
 * Monday at midnight. Without `choice`, it is the authored district. A generated city has the people of its size:
 * the household list of the `core` pack, used as often as that takes. Its character says how many of them have a car.
 * With `randomEvents`, the dice decide every day what happens in the city. Without them, only a command starts an event.
 */
export function loadCity(packText: string, seed: number, choice?: CityChoice, randomEvents = false) {
  const core = load('core', packText, corePackSchema);
  // Sorted by id, as the config wants them.
  const cities = choice && load('cities', choice.packText, citiesPackSchema);
  const packs = cities === undefined ? [core] : [cities, core];
  // Creating the run refuses a size or a character that the pack does not have.
  const people = cities?.sections.sizes.find(({ id }) => id === choice?.size)?.people ?? 0;
  const cars = cities?.sections.characters.find(({ id }) => id === choice?.character)?.cars ?? 0;
  const inList = core.sections.households.reduce((sum, { count, members }) => sum + count * members.length, 0);
  const generated = choice && { sizePreset: choice.size, city: { character: choice.character, generator: GENERATOR_VERSION }, domains: { citizens: { householdLists: people / inList, cars } } };
  return {
    config: { ...defaultSimConfig(seed), ...generated, features: randomEvents ? { [RANDOM_EVENTS]: true } : {}, dataPacks: packs.map(({ manifest: { id, version }, hash }) => ({ id, version, hash })) },
    modules: createCityModules,
    simulation: { packs },
    queries: cityQueries(core, cities?.sections.streets),
  } satisfies WorkerHostOptions;
}
