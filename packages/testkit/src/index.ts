/**
 * @cityscape/testkit (PHASE_0_PLAN §6.1, §9 D5): test-only fixtures. Importable only from tests,
 * `apps/headless` and `tools` (dependency-cruiser `not-to-testkit-from-runtime`).
 */
export {
  createToyDomain,
  DEFAULT_TOY_SETTINGS,
  TOY_AGENT,
  TOY_COMMANDS,
  TOY_DOMAIN,
  TOY_EVENTS,
  TOY_MESSAGES,
  TOY_NUDGE_ORDER,
  TOY_ORDER,
  TOY_STATS,
  TOY_STREAMS,
  toySettings,
  type ToyCommand,
  type ToyDomain,
  type ToyMessages,
  type ToyProbe,
  type ToySettings,
} from './toy-domain.js';
export { createToyMicro, TOY_PARTICLE, TOY_WINDOW, type ToyMicro, type ToyWindow } from './toy-micro.js';
export { createSyntheticDomain, SYNTHETIC_ROW, type SyntheticDomain, type SyntheticOptions } from './synthetic-stores.js';
export { createToyRun, hashTrail, minutes, toyConfig, toyModules, type ToyRun, type ToyRunOptions } from './scenarios.js';
export {
  createRequestFixture,
  REQUEST_SPOTS,
  REQUEST_VISITORS,
  type CourierPorts,
  type RequestFixture,
  type RequestFixtureOptions,
  type RequestFixtureStats,
  type RequestViolation,
  type VenuePorts,
} from './request-fixture.js';
