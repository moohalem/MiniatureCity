/**
 * Command values (SIMULATION_DESIGN.md §6). The kernel does not know the project's command set:
 * `protocol` (PR F) defines the `Command` union; the kernel only requires that a command is a
 * JSON-plain object with a string discriminant `k` from a closed list of kinds.
 */
import { err, ok, type Result } from '../result.js';
import type { SimTime } from '../time.js';

export type CommandValue = null | boolean | number | string | readonly CommandValue[] | { readonly [key: string]: CommandValue };

export interface Command {
  readonly k: string;
  readonly [field: string]: CommandValue;
}

/** A command with the instant it applies at (`applyAt`) and its sequence number (`cseq`). */
export interface StampedCommand<C extends Command = Command> {
  readonly applyAt: SimTime;
  readonly cseq: number;
  readonly cmd: C;
}

export interface CommandError {
  readonly code: 'not-an-object' | 'unknown-kind' | 'bad-value';
  readonly message: string;
}

/** Deepest nesting accepted inside a command. */
export const MAX_COMMAND_DEPTH = 16;

class Bad {
  readonly message: string;
  constructor(message: string) {
    this.message = message;
  }
}

/**
 * Validates `cmd` against the closed list `kinds` and returns a deep-frozen copy. Allowed values:
 * null, booleans, finite numbers, strings, arrays and plain objects of those, nested at most
 * `MAX_COMMAND_DEPTH` levels. The copy means later changes to the caller's object cannot alter a
 * stamped or logged command.
 */
export function checkCommand<C extends Command>(cmd: unknown, kinds: readonly string[]): Result<C, CommandError> {
  if (!isPlainObject(cmd)) return err({ code: 'not-an-object', message: 'a command must be a plain object' });
  const k: unknown = cmd['k'];
  if (typeof k !== 'string' || !kinds.includes(k)) {
    return err({ code: 'unknown-kind', message: `unknown command kind: ${typeof k === 'string' ? `'${k}'` : typeof k}` });
  }
  const out = copyValue(cmd, 'cmd', 0);
  return out instanceof Bad ? err({ code: 'bad-value', message: out.message }) : ok(out as unknown as C);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const p: unknown = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}

function copyValue(v: unknown, path: string, depth: number): CommandValue | Bad {
  if (depth > MAX_COMMAND_DEPTH) return new Bad(`nested deeper than ${MAX_COMMAND_DEPTH} at ${path}`);
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : new Bad(`non-finite number at ${path}`);
  if (Array.isArray(v)) {
    const out: CommandValue[] = [];
    for (let i = 0; i < v.length; i++) {
      const c = copyValue(v[i], `${path}[${i}]`, depth + 1);
      if (c instanceof Bad) return c;
      out.push(c);
    }
    return Object.freeze(out);
  }
  if (isPlainObject(v)) {
    const out: Record<string, CommandValue> = {};
    for (const key of Object.keys(v)) {
      const c = copyValue(v[key], `${path}.${key}`, depth + 1);
      if (c instanceof Bad) return c;
      out[key] = c;
    }
    return Object.freeze(out);
  }
  return new Bad(`unsupported value (${typeof v}) at ${path}`);
}

/** JSON with object keys sorted (UTF-16 code-unit order), so equal commands give equal bytes. */
export function canonicalJson(v: CommandValue): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${(v as readonly CommandValue[]).map(canonicalJson).join(',')}]`;
  const o = v as { readonly [key: string]: CommandValue };
  const keys = Object.keys(o).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k] ?? null)}`).join(',')}}`;
}
