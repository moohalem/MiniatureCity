/**
 * The simulation worker of the browser shell (ADR-003, T8.1). Everything below runs off the UI
 * thread; the page talks to it only through the protocol's worker channel.
 */
import { defaultSimConfig, startWorker } from '@cityscape/sim-host';
import { createShellDomain } from './shell-domain.js';

startWorker({ config: defaultSimConfig(1), modules: () => [createShellDomain()] });
