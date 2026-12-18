/**
 * @cityscape/contracts (ARCHITECTURE.md §5): the shared vocabulary that lets domains exchange
 * events, messages and commands without importing each other. Imports only `kernel` types and
 * helpers (§5 rule 4). Defines no domain-specific kinds.
 */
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
