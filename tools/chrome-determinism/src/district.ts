/** The world hash of a run with the `core` pack: the same function runs in Node and in Chromium. */
import { loadPack } from '@cityscape/data';
import { corePackSchema, createSimulation, validateSimConfig } from '@cityscape/sim-host';
import { toyConfig, toyModules } from '@cityscape/testkit';

export function districtHash(packText: string): number {
  const pack = loadPack(packText, corePackSchema);
  if (!pack.ok) throw new Error(`core pack: ${JSON.stringify(pack.error)}`);
  const { manifest, hash } = pack.value;
  const run = { seed: 1, toy: { agents: 1 }, synthetic: false } as const;
  const config = validateSimConfig({ ...toyConfig(run), dataPacks: [{ id: manifest.id, version: manifest.version, hash }] });
  if (!config.ok) throw new Error(config.error);
  const { world } = createSimulation(config.value, toyModules(run), { packs: [pack.value] });
  if (world === undefined) throw new Error('the run has no world');
  return world.hash;
}
