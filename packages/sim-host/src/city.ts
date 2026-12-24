/** The domains of a city run, in construction order. Modules serve one simulation, so call it for each. */
import { createCitizens } from '@cityscape/citizens';
import type { DomainModule } from '@cityscape/contracts';
import { createEconomy } from '@cityscape/economy';
import { createFacilities } from '@cityscape/facilities';
import { createMobility } from '@cityscape/mobility';

export function createCityModules(): DomainModule[] {
  return [createFacilities(), createEconomy(), createMobility(), createCitizens()];
}
