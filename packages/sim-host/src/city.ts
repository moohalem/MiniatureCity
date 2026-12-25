/** The city: its domains, and all that a run with the `core` pack needs. */
import { createCitizens } from '@cityscape/citizens';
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
  return [createFacilities(), createEconomy(), createMobility(), createCitizens()];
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
 * Monday at midnight. Without `choice`, it is the authored district. A generated city has nobody in it yet.
 */
export function loadCity(packText: string, seed: number, choice?: CityChoice) {
  const core = load('core', packText, corePackSchema);
  // Sorted by id, as the config wants them.
  const packs = choice === undefined ? [core] : [load('cities', choice.packText, citiesPackSchema), core];
  const generated = choice && { sizePreset: choice.size, city: { character: choice.character, generator: GENERATOR_VERSION }, domains: { citizens: { householdLists: 0 } } };
  return {
    config: { ...defaultSimConfig(seed), ...generated, dataPacks: packs.map(({ manifest: { id, version }, hash }) => ({ id, version, hash })) },
    modules: createCityModules,
    simulation: { packs },
    queries: cityQueries(core),
  } satisfies WorkerHostOptions;
}
