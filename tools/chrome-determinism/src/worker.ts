/**
 * The harness's simulation worker (T8.2): the run of the toy or the city named by the
 * worker's `name` (JSON `HarnessParams` or `CityParams`), simulated unpaced to its end through the same `WorkerHost` the browser shell
 * uses, keeping every minute hash for `host.minuteHashes`.
 */
import { commandLogFromNdjson, loadCity, MINUTE, startWorker } from '@cityscape/sim-host';
import citiesText from '../../../packs/cities/pack.json?raw';
import packText from '../../../packs/core/pack.json?raw';
import { checkParams, harnessConfig, harnessModules, rainLog, type CityParams } from './params.js';

declare const self: { readonly name: string };

// The name of a toy run has `poke: true` for the harness self-test only: one toy
// command submitted before the first slice, so this run diverges from Node's on purpose.
const { poke, ...raw } = JSON.parse(self.name) as Record<string, unknown>;
const params = 'city' in raw ? (raw as unknown as CityParams) : checkParams(raw);
function city({ seed, generated, events, rain }: CityParams): Parameters<typeof startWorker>[0] {
  const loaded = loadCity(packText, seed, generated && { packText: citiesText, ...generated }, events === true);
  const replay = rain && commandLogFromNdjson(rainLog(rain), ['setRain']);
  if (!replay?.ok) return loaded;
  // The host leaves `replay` to the simulation. That is only right without saves, as here.
  const simulation = { ...loaded.simulation, replay: replay.value };
  return { ...loaded, simulation };
}
const host = startWorker({
  ...('city' in params ? city(params) : { config: harnessConfig(params), modules: () => harnessModules(params) }),
  runUntil: params.minutes * MINUTE,
  minuteHistory: params.minutes,
  sliceBudgetMs: 50,
  sliceMs: 0,
});
if (poke === true) host.host?.sim.submit({ k: 'poke', agent: 0 });
