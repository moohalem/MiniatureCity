/**
 * The harness's simulation worker (T8.2): the toy run named by the worker's `name` (JSON
 * `HarnessParams`), simulated unpaced to its end through the same `WorkerHost` the browser shell
 * uses, keeping every minute hash for `host.minuteHashes`.
 */
import { MINUTE, startWorker } from '@cityscape/sim-host';
import { checkParams, harnessConfig, harnessModules } from './params.js';

declare const self: { readonly name: string };

// The name is `HarnessParams` JSON, plus `poke: true` for the harness self-test only: one toy
// command submitted before the first slice, so this run diverges from Node's on purpose.
const { poke, ...raw } = JSON.parse(self.name) as Record<string, unknown>;
const params = checkParams(raw);
const host = startWorker({
  config: harnessConfig(params),
  modules: () => harnessModules(params),
  runUntil: params.minutes * MINUTE,
  minuteHistory: params.minutes,
  sliceBudgetMs: 50,
  sliceMs: 0,
});
if (poke === true) host.host?.sim.submit({ k: 'poke', agent: 0 });
