/**
 * Worker entry (ADR-003, T8.1): what a worker script calls to run a simulation. An application's
 * worker module is two lines:
 *
 * ```ts
 * import { defaultSimConfig, startWorker } from '@cityscape/sim-host';
 * startWorker({ config: defaultSimConfig(1), modules: () => [] });
 * ```
 *
 * The worker global scope is reached only here (lint allows `self` in this file and in the host
 * adapters, never in deterministic code).
 */
import { WorkerHost, type WorkerHostOptions, type WorkerScope } from './worker-host.js';

declare const self: unknown;

/** Starts a `WorkerHost` on the current worker's global scope (or on `scope`, for tests). */
export function startWorker(opts: WorkerHostOptions, scope: WorkerScope = self as WorkerScope): WorkerHost {
  const host = new WorkerHost(scope, opts);
  host.start();
  return host;
}
