/**
 * @cityscape/sim-host (ARCHITECTURE.md §6.10): the only orchestrator. Composes domains, runs the
 * advance loop (SIMULATION §3.3), micro participants (D3), housekeeping (D4), save/load and replay
 * (SIMULATION §6, §8), pacing (§2.2) and the Node host. Wall time is read only in host adapters.
 */
export { defaultSimConfig, packRefs, SIM_CONFIG_FORMAT, simConfigIdentity, simConfigText, validateSimConfig, type PackPin, type SimConfig } from './config.js';
export type { DomainModule, DomainPorts, DomainScheduler, ExtraChunk, InitContext, InvariantContext, InvariantReport, MessageSender, PortGroup, RegisterContext, StoreViews } from '@cityscape/contracts';
export { CORE_PACK_ID, type MicroParticipant } from '@cityscape/contracts';
export { citiesPackSchema, corePackSchema } from './world.js';
export { createCityModules, loadCity, type CityChoice } from './city.js';
export { cityQueries, type CityCitizen, type CityMap, type CityMoves, type CityNow, type CityMoney, type CityStop, type MapPoint } from './city-queries.js';
export {
  createSimulation,
  EXTRA_CHUNK_BASE,
  HOUSEKEEPING_EVENT,
  InvariantError,
  MAX_PASSES_PER_INSTANT,
  MAX_SAME_TIME_PASSES,
  restoreSimulation,
  Simulation,
  UNLIMITED,
  type AdvanceResult,
  type HashDetail,
  type StoreHashDetail,
  type InvariantMode,
  type InvariantViolation,
  type MinuteRecord,
  type RestoreSimulationOptions,
  type SaveOptions,
  type SimTelemetry,
  type SimulationOptions,
  type WallBudget,
} from './simulation.js';
export { DEFAULT_MAX_BACKLOG_WALL_MS, DEFAULT_SPEED, DEFAULT_SPEED_WINDOW_MS, Pacer, type Advanceable, type PacerOptions, type SliceResult } from './pacing.js';
export { MemorySlots, PacedHost, type CommandOutcome, type HostError, type HostTelemetry, type PacedHostOptions, type SaveSlots, type WallClock } from './host.js';
export { NodeHost, SYSTEM_WALL_CLOCK, type NodeHostOptions } from './node-host.js';
export {
  DETAIL_LEVELS,
  detailCheckpoint,
  minuteCheckpoint,
  parseRunRecord,
  recordLine,
  RUN_RECORD_FORMAT,
  RUN_RECORD_KIND,
  storeKey,
  type Checkpoint,
  type DetailLevel,
  type RunRecord,
  type RunRecordError,
  type RunRecordHeader,
  type StoreCheckpoint,
} from './run-record.js';
// Kernel values an application needs to drive a run (apps import only sim-host, ARCHITECTURE §5.1).
export { CommandLog, commandLogFromNdjson, DAY, HOUR, MINUTE, simTime, type SimTime } from '@cityscape/kernel';
// Browser hosting (T8.1): the worker side and the main-thread client of the worker channel.
export { SYSTEM_TIMERS, WORKER_QUERY_KINDS, WorkerHost, type HostQuery, type HostTimers, type WorkerHostOptions, type WorkerHostState, type WorkerScope } from './worker-host.js';
export { startWorker } from './worker-entry.js';
export { WorkerClient, type CommandReply, type WorkerClientError, type WorkerClientHandlers, type WorkerClientState, type WorkerLike, type WorkerReady } from './worker-client.js';
export { FRAME_HEADER_BYTES, SPEED_PRESETS, type FrameHeader, type QueryResponse, type SpeedPreset } from '@cityscape/protocol';
