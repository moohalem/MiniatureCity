/**
 * @cityscape/protocol (ARCHITECTURE.md §5 L0, §9): the message shapes between the simulation host
 * and its clients: the Phase 0 command subset, the frame header, query envelopes and event-log
 * records, with validators for the receiving side. Imports only `kernel`; no rendering, browser or
 * Node APIs, and no domain-specific kinds.
 */
export {
  copyJson,
  DOTTED_NAME_PATTERN,
  MAX_JSON_DEPTH,
  MAX_NAME_LENGTH,
  NAME_PATTERN,
  PROTOCOL_VERSION,
  type ProtocolError,
  type ProtocolErrorCode,
} from './common.js';
export {
  HOST_COMMAND_KINDS,
  isHostCommand,
  isTimeControl,
  SESSION_KINDS,
  SLOT_PATTERN,
  SPEED_PRESETS,
  TIME_CONTROL_KINDS,
  validateCommand,
  type ClientCommand,
  type HostCommand,
  type HostCommandKind,
  type LoadCommand,
  type PauseCommand,
  type ResumeCommand,
  type SaveCommand,
  type SessionCommand,
  type SetSpeedCommand,
  type SpeedPreset,
  type TimeControlCommand,
} from './commands.js';
export { FRAME_HEADER_BYTES, FRAME_SCHEMA, readFrameHeader, validateFrameHeader, writeFrameHeader, type FrameHeader } from './frame.js';
export { QUERY_ERROR_CODES, validateQueryRequest, validateQueryResponse, type QueryArgs, type QueryErrorCode, type QueryRequest, type QueryResponse } from './query.js';
export { EVENT_LOG_LEVELS, MAX_EVENT_DATA_FIELDS, MAX_EVENT_STRING_LENGTH, validateEventLogRecord, type EventLogLevel, type EventLogRecord } from './event-log.js';
