/**
 * Phase 0 command subset (SIMULATION_DESIGN.md §6, plan §4.5, D1).
 *
 * | Kind | Class | Handling |
 * | --- | --- | --- |
 * | `setSpeed`, `pause`, `resume` | time control | act on the host's pacing loop at once; never stamped, queued or logged; never change the state hash |
 * | `save`, `load` | session | handled by the host between instants (PR G, T6.3) |
 * | anything else | domain | a kernel `Command` whose `k` is in the run's closed command registry (contracts `KindRegistry.commandNames()`); stamped `applyAt = now + 1 ms` (D1) and logged |
 *
 * The rest of SIMULATION §6 (`setAttention`, `setWeather`, `triggerEvent`, `closeRoad`,
 * `declareHoliday`, `governor`) arrives with the systems that consume it (Phase 2+); `governor`
 * with the fidelity governor, whose policy shape does not exist yet.
 */
import { checkCommand, ok, requireRange, type Command, type Result } from '@cityscape/kernel';
import { extraKeys, fail, inexactJson, isPlainObject, pathOf, type ProtocolError } from './common.js';

/** SIMULATION §2.3 speed presets: game ms per wall ms. Pause is its own command (speed 0). */
export const SPEED_PRESETS = Object.freeze([1, 5, 30, 120, 600] as const);
export type SpeedPreset = (typeof SPEED_PRESETS)[number];

export type SetSpeedCommand = { readonly k: 'setSpeed'; readonly speed: SpeedPreset };
export type PauseCommand = { readonly k: 'pause' };
export type ResumeCommand = { readonly k: 'resume' };
export type TimeControlCommand = SetSpeedCommand | PauseCommand | ResumeCommand;

export type SaveCommand = { readonly k: 'save'; readonly slot: string };
export type LoadCommand = { readonly k: 'load'; readonly slot: string };
export type SessionCommand = SaveCommand | LoadCommand;

/** Commands the host handles itself. */
export type HostCommand = TimeControlCommand | SessionCommand;
export type HostCommandKind = HostCommand['k'];

/** What a client may send: a host command or a domain command of type `D`. */
export type ClientCommand<D extends Command = Command> = HostCommand | D;

export const TIME_CONTROL_KINDS = Object.freeze(['setSpeed', 'pause', 'resume'] as const);
export const SESSION_KINDS = Object.freeze(['save', 'load'] as const);
/** Reserved command kinds; a domain may not register one of these names. */
export const HOST_COMMAND_KINDS: readonly HostCommandKind[] = Object.freeze([...TIME_CONTROL_KINDS, ...SESSION_KINDS]);

/** Save-slot names: 1–64 letters, digits, `_` or `-`, starting with a letter or digit. */
export const SLOT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const hostKinds: readonly string[] = HOST_COMMAND_KINDS;

export function isHostCommand(c: ClientCommand): c is HostCommand {
  return hostKinds.includes(c.k);
}
/** True for `setSpeed`, `pause`, `resume`: never stamped, queued or logged. */
export function isTimeControl(c: ClientCommand): c is TimeControlCommand {
  return c.k === 'setSpeed' || c.k === 'pause' || c.k === 'resume';
}

function hostCommand(o: Record<string, unknown>, k: HostCommandKind): Result<HostCommand, ProtocolError> {
  const fields = k === 'setSpeed' ? ['k', 'speed'] : k === 'save' || k === 'load' ? ['k', 'slot'] : ['k'];
  const extra = extraKeys(o, fields);
  if (extra.length > 0) return fail('bad-shape', '$', `'${k}' has unknown field(s): ${extra.join(', ')}`);
  if (k === 'setSpeed') {
    const speed = o['speed'];
    if (typeof speed !== 'number') return fail('bad-shape', '$.speed', 'speed must be a number');
    if (!(SPEED_PRESETS as readonly number[]).includes(speed)) return fail('bad-value', '$.speed', `speed must be one of ${SPEED_PRESETS.join(', ')}; got ${String(speed)}`);
    return ok(Object.freeze({ k, speed: speed as SpeedPreset }));
  }
  if (k === 'save' || k === 'load') {
    const slot = o['slot'];
    if (typeof slot !== 'string') return fail('bad-shape', '$.slot', 'slot must be a string');
    if (!SLOT_PATTERN.test(slot)) return fail('bad-value', '$.slot', `invalid slot name: ${JSON.stringify(slot)}`);
    return ok(Object.freeze({ k, slot }));
  }
  return ok(Object.freeze({ k }));
}

/**
 * Validates a command received from a client. Host commands are checked field by field; any other
 * `k` must be in `domainKinds` and is checked by the kernel's `checkCommand` (JSON-plain values,
 * depth limit, no `-0` since Phase 1 PR 0) plus the protocol rule that numbers have an exact JSON
 * form (no `-0`; kept as defence in depth). A `bad-value` is reported at the path of the offending
 * value (from the kernel's `CommandError.at`). Returns a frozen copy. Throws
 * `KernelError('range')` if `domainKinds` contains a reserved host kind.
 */
export function validateCommand<D extends Command>(value: unknown, domainKinds: readonly D['k'][]): Result<ClientCommand<D>, ProtocolError> {
  requireRange(Array.isArray(domainKinds), 'domainKinds must be an array');
  for (const k of domainKinds) requireRange(!hostKinds.includes(k), `'${k}' is a reserved host command kind`);
  if (!isPlainObject(value)) return fail('bad-shape', '$', 'a command must be a plain object');
  const k = value['k'];
  if (typeof k !== 'string') return fail('bad-shape', '$.k', 'command kind k must be a string');
  if (hostKinds.includes(k)) return hostCommand(value, k as HostCommandKind);
  const checked = checkCommand<D>(value, domainKinds);
  if (!checked.ok) {
    const e = checked.error;
    if (e.code === 'unknown-kind') return fail('unknown-kind', '$.k', e.message);
    if (e.code === 'not-an-object') return fail('bad-shape', '$', e.message);
    return fail('bad-value', (e.at ?? []).reduce<string>(pathOf, '$'), e.message);
  }
  const bad = inexactJson(checked.value);
  if (bad !== undefined) return fail('bad-value', bad, 'number has no exact JSON form (-0)');
  return checked;
}
