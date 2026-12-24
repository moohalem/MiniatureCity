/**
 * @cityscape/contracts (ARCHITECTURE.md §5): the shared vocabulary that lets domains exchange
 * events, messages and commands without importing each other, and the contract every domain
 * implements. Imports `kernel`, and types from `data` and `world` (§5 rule 4). Defines no
 * domain-specific kinds.
 */
export { CORE_PACK_ID, SIM_CONFIG_FORMAT, type PackPin, type SimConfig } from './config.js';
export type { DomainModule, DomainPorts, DomainScheduler, ExtraChunk, InitContext, InvariantContext, InvariantReport, MessageSender, PortGroup, RegisterContext, StoreViews } from './domain.js';
export type { MicroParticipant } from './micro.js';
export { CITY_DOMAINS, defineDomains, DOMAIN_ORDER, HOUSEKEEPING_ORDER, MAX_DOMAIN_ORDER, NAME_PATTERN, type DomainName, type DomainTable } from './domains.js';
export {
  commandKinds,
  eventKinds,
  KindRegistry,
  MAX_KIND_ID,
  messageKinds,
  streamIds,
  type AnyKindSet,
  type CommandKindSet,
  type EventKindSet,
  type KindEntry,
  type KindSpace,
  type MessageKindSet,
  type StreamIdSet,
} from './kinds.js';
