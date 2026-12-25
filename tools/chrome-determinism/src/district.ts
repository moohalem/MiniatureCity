/** Cities at the start of a run: the same functions run in Node and in Chromium. */
import { createSimulation, loadCity } from '@cityscape/sim-host';

export interface DistrictHashes {
  readonly world: number;
  /** The whole state, with the citizens in their homes. */
  readonly state: number;
}

export function districtHashes(packText: string): DistrictHashes {
  const { config, modules, simulation } = loadCity(packText, 1);
  const sim = createSimulation(config, modules(), simulation);
  if (sim.world === undefined) throw new Error('the run has no world');
  return { world: sim.world.hash, state: sim.stateHash().global };
}

/** The world hash of seed 1 for each character and size of the `cities` pack, such as `old-town city`. */
export function generatedHashes(coreText: string, citiesText: string): Record<string, number> {
  const { characters, sizes } = (JSON.parse(citiesText) as { sections: Record<'characters' | 'sizes', { id: string }[]> }).sections;
  const hashes: Record<string, number> = {};
  for (const { id: character } of characters) {
    for (const { id: size } of sizes) {
      const { config, modules, simulation } = loadCity(coreText, 1, { packText: citiesText, character, size });
      // Without people, who take long to place and are not part of the world.
      const empty = { ...config, domains: { citizens: { householdLists: 0 } } };
      hashes[`${character} ${size}`] = createSimulation(empty, modules(), simulation).world!.hash;
    }
  }
  return hashes;
}
