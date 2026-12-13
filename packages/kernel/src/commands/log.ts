/**
 * The command log (SIMULATION_DESIGN.md §6): every stamped command, in `(applyAt, cseq)` order.
 * A run is reproducible from `(SimConfig, snapshot or seed, command log)`.
 *
 * NDJSON form: one line per command, `{"applyAt":…,"cmd":{…},"cseq":…}` with object keys sorted
 * (canonical JSON), each line ending in `\n`. Equal logs therefore give equal bytes, and
 * `commandLogFromNdjson(log.toNdjson())` reproduces the log exactly. The reader treats its input as
 * untrusted (ARCHITECTURE §11): every line is parsed and validated, and the first problem is
 * returned as an error with its line number; nothing throws.
 */
import { KernelError } from '../errors.js';
import { err, ok, type Result } from '../result.js';
import type { SimTime } from '../time.js';
import { canonicalJson, checkCommand, type Command, type StampedCommand } from './command.js';

export interface CommandLogError {
  /** 1-based line number of the first problem. */
  readonly line: number;
  readonly message: string;
}

export class CommandLog<C extends Command = Command> {
  readonly #entries: StampedCommand<C>[] = [];

  get size(): number {
    return this.#entries.length;
  }

  /** Appends a stamped command; it must continue the `(applyAt, cseq)` order. */
  append(c: StampedCommand<C>): void {
    const last = this.#entries[this.#entries.length - 1];
    if (last !== undefined && (c.cseq !== last.cseq + 1 || c.applyAt < last.applyAt)) {
      throw new KernelError('state', `command log out of order at cseq ${c.cseq}`);
    }
    this.#entries.push(c);
  }

  entries(): Iterable<StampedCommand<C>> {
    return this.#entries.values();
  }

  toNdjson(): string {
    let s = '';
    for (const c of this.#entries) s += `${canonicalJson({ applyAt: c.applyAt, cmd: c.cmd, cseq: c.cseq })}\n`;
    return s;
  }
}

/** Parses an NDJSON command log, accepting only the kinds in `kinds`. */
export function commandLogFromNdjson<C extends Command = Command>(
  text: string,
  kinds: readonly string[],
): Result<CommandLog<C>, CommandLogError> {
  if (typeof text !== 'string') return err({ line: 0, message: 'command log must be a string' });
  const log = new CommandLog<C>();
  if (text === '') return ok(log);
  if (!text.endsWith('\n')) return err({ line: text.split('\n').length, message: 'missing final newline' });
  const lines = text.slice(0, -1).split('\n');
  let prev: StampedCommand<C> | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = i + 1;
    let v: unknown;
    try {
      v = JSON.parse(lines[i] ?? '');
    } catch {
      return err({ line, message: 'not valid JSON' });
    }
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return err({ line, message: 'entry must be an object' });
    const e = v as Record<string, unknown>;
    const keys = Object.keys(e).sort();
    if (keys.join(',') !== 'applyAt,cmd,cseq') return err({ line, message: `entry must have exactly applyAt, cmd, cseq (got ${keys.join(', ')})` });
    const applyAt = e['applyAt'];
    const cseq = e['cseq'];
    if (typeof applyAt !== 'number' || !Number.isSafeInteger(applyAt) || applyAt < 1) return err({ line, message: 'applyAt must be a safe integer >= 1' });
    if (typeof cseq !== 'number' || !Number.isSafeInteger(cseq) || cseq < 0) return err({ line, message: 'cseq must be a non-negative safe integer' });
    if (prev !== undefined && cseq !== prev.cseq + 1) return err({ line, message: `cseq ${cseq} does not follow ${prev.cseq}` });
    if (prev !== undefined && applyAt < prev.applyAt) return err({ line, message: `applyAt ${applyAt} is earlier than ${prev.applyAt}` });
    const cmd = checkCommand<C>(e['cmd'], kinds);
    if (!cmd.ok) return err({ line, message: cmd.error.message });
    const stamped: StampedCommand<C> = Object.freeze({ applyAt: applyAt as SimTime, cseq, cmd: cmd.value });
    log.append(stamped);
    prev = stamped;
  }
  return ok(log);
}
