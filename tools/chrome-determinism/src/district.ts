/** The city at the start of a run with the `core` pack: the same function runs in Node and in Chromium. */
import { loadPack } from '@cityscape/data';
import { corePackSchema, createCityModules, createSimulation, defaultSimConfig, validateSimConfig } from '@cityscape/sim-host';

export interface DistrictHashes {
  readonly world: number;
  /** The whole state, with the citizens in their homes. */
  readonly state: number;
}

export function districtHashes(packText: string): DistrictHashes {
  const pack = loadPack(packText, corePackSchema);
  if (!pack.ok) throw new Error(`core pack: ${JSON.stringify(pack.error)}`);
  const { manifest, hash } = pack.value;
  const config = validateSimConfig({ ...defaultSimConfig(1), dataPacks: [{ id: manifest.id, version: manifest.version, hash }] });
  if (!config.ok) throw new Error(config.error);
  const sim = createSimulation(config.value, createCityModules(), { packs: [pack.value] });
  if (sim.world === undefined) throw new Error('the run has no world');
  return { world: sim.world.hash, state: sim.stateHash().global };
}
