/** The city at the start of a run with the `core` pack: the same function runs in Node and in Chromium. */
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
