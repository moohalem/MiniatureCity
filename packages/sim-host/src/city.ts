/** The city: its domains, and all that a run with the `core` pack needs. */
import { createCitizens } from '@cityscape/citizens';
import type { DomainModule } from '@cityscape/contracts';
import { loadPack } from '@cityscape/data';
import { createEconomy } from '@cityscape/economy';
import { createFacilities } from '@cityscape/facilities';
import { KernelError } from '@cityscape/kernel';
import { createMobility } from '@cityscape/mobility';
import { cityQueries } from './city-queries.js';
import { defaultSimConfig } from './config.js';
import type { WorkerHostOptions } from './worker-host.js';
import { corePackSchema } from './world.js';

/** The domains of a city run, in construction order. Modules serve one simulation, so call it for each. */
export function createCityModules(): DomainModule[] {
  return [createFacilities(), createEconomy(), createMobility(), createCitizens()];
}

/** A run of the city from the text of the `core` pack, for `startWorker` or `createSimulation`. It starts on a Monday at midnight. */
export function loadCity(packText: string, seed: number) {
  const pack = loadPack(packText, corePackSchema);
  if (!pack.ok) throw new KernelError('range', `core pack: ${JSON.stringify(pack.error)}`);
  const { manifest, hash } = pack.value;
  return {
    config: { ...defaultSimConfig(seed), dataPacks: [{ id: manifest.id, version: manifest.version, hash }] },
    modules: createCityModules,
    simulation: { packs: [pack.value] },
    queries: cityQueries(pack.value),
  } satisfies WorkerHostOptions;
}
