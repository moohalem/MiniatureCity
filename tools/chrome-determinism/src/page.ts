/**
 * The harness page (T8.2). `window.cityscapeRun(params)` starts the worker, waits until it has
 * simulated to the end (paused at exactly `minutes × 60 000` ms), then returns what the Node side
 * needs to compare: the worker's SimConfig and id, every minute checkpoint and the final hash
 * detail (columns), plus wall-clock timing for the log. `window.cityscapeDistrictHashes(packText)`
 * returns the world and state hashes at the start of a run with that `core` pack, and
 * `window.cityscapeGeneratedHashes(coreText, citiesText)` the world hashes of the generated cities.
 */
import { MINUTE, WorkerClient, type QueryResponse } from '@cityscape/sim-host';
import { districtHashes, generatedHashes } from './district.js';
import type { CityParams, HarnessParams } from './params.js';

export interface BrowserRun {
  readonly config: unknown;
  readonly configId: number;
  readonly now: number;
  readonly dropped: number;
  readonly checkpoints: unknown[];
  readonly finalDetail: unknown;
  readonly wallMs: number;
  readonly userAgent: string;
}

const result = (r: QueryResponse): Record<string, unknown> => {
  if (!r.ok) throw new Error(`query ${r.id} failed: ${r.error.code}: ${r.error.message}`);
  return r.result as Record<string, unknown>;
};

/**
 * `poke` (self-test only): the worker submits one toy `poke` command before its first slice, so
 * the browser run diverges from the Node run on purpose and the failure report can be checked.
 */
async function run(params: HarnessParams | CityParams, opts: { readonly poke?: boolean } = {}): Promise<BrowserRun> {
  const t0 = performance.now();
  const until = params.minutes * MINUTE;
  let done!: () => void;
  let failed!: (e: Error) => void;
  const finished = new Promise<void>((res, rej) => {
    done = res;
    failed = rej;
  });
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: JSON.stringify(opts.poke === true ? { ...params, poke: true } : params) });
  const client = new WorkerClient(worker, {
    onFrame: (h) => {
      if (h.now === until && h.speed === 0) done();
    },
    onError: (e) => {
      if (e.fatal) failed(new Error(`worker ${e.source} error: ${e.message}`));
    },
  });
  try {
    await client.ready;
    await finished;
    const cfg = result(await client.query('host.config'));
    const minutes = result(await client.query('host.minuteHashes'));
    const detail = result(await client.query('host.hashDetail', { level: 'columns' }));
    return {
      config: cfg['config'],
      configId: cfg['configId'] as number,
      now: minutes['now'] as number,
      dropped: minutes['dropped'] as number,
      checkpoints: minutes['checkpoints'] as unknown[],
      finalDetail: detail,
      wallMs: performance.now() - t0,
      userAgent: navigator.userAgent,
    };
  } finally {
    await client.shutdown().catch(() => undefined);
  }
}

Object.assign(window, { cityscapeRun: run, cityscapeDistrictHashes: districtHashes, cityscapeGeneratedHashes: generatedHashes });
