/**
 * The command queue (SIMULATION_DESIGN.md §6, PHASE_0_PLAN.md §4.5, deviation D1).
 *
 * Stamping: `submit(cmd, receivedAt)` stamps `applyAt = receivedAt + 1 ms`, where `receivedAt` is
 * the last processed instant (`clock.now`), and a command sequence number `cseq` (global, from 0).
 * The host makes `applyAt` an instant and applies due commands first in it (step 0), so a live run
 * and a replay of its log apply every command at the same instant and in the same order. There is no
 * "apply now" path: commands are never applied in the instant during which they arrive.
 *
 * Order: `(applyAt, cseq)`. `receivedAt` may not go backwards (`KernelError('state')`), so the
 * queue is always in that order. `takeDue(t)` returns the commands with `applyAt === t`; finding one
 * with `applyAt < t` means the host skipped its instant and throws `KernelError('state')`.
 *
 * Replay: `enqueue(stamped)` accepts already-stamped commands (from a `CommandLog`), which must
 * continue the sequence (`cseq` = next expected, `applyAt` not earlier than the last one).
 * Time-control commands (`setSpeed`, pause, resume) never reach this queue: they act on the
 * host's pacing loop and are not part of the deterministic identity.
 */
import { KernelError, requireRange } from '../errors.js';
import { f64leBytes } from '../hash/encode.js';
import { xxhash32 } from '../hash/xxhash32.js';
import { simTime, type SimTime } from '../time.js';
import { checkCommand, type Command, type CommandError, type StampedCommand } from './command.js';
import type { Result } from '../result.js';
import type { CommandLog } from './log.js';

/** Command queue state between instants (snapshot form). */
export interface CommandQueueState<C extends Command = Command> {
  readonly nextCseq: number;
  readonly lastReceivedAt: number;
  readonly lastApplyAt: number;
  /** The command cursor: commands applied so far. */
  readonly applied: number;
  /** Commands queued and not yet applied, in `(applyAt, cseq)` order. */
  readonly pending: readonly StampedCommand<C>[];
}

export interface CommandQueueOptions {
  /** The closed list of command kinds this run accepts. */
  readonly kinds: readonly string[];
  /** Live submissions are appended here. */
  readonly log?: CommandLog;
}

export class CommandQueue<C extends Command = Command> {
  readonly kinds: readonly string[];
  readonly #log: CommandLog | undefined;
  #pending: StampedCommand<C>[] = [];
  #head = 0;
  #nextCseq = 0;
  #lastReceivedAt = 0;
  #lastApplyAt = 0;
  #applied = 0;

  constructor(opts: CommandQueueOptions) {
    requireRange(Array.isArray(opts.kinds) && opts.kinds.every((k) => typeof k === 'string' && k.length > 0), 'command kinds must be non-empty strings');
    this.kinds = Object.freeze([...opts.kinds]);
    this.#log = opts.log;
  }

  /** Commands queued and not yet taken. */
  get pending(): number {
    return this.#pending.length - this.#head;
  }
  /** The `cseq` the next command will get. */
  get nextCseq(): number {
    return this.#nextCseq;
  }

  /** Checks a command without queuing it; returns the frozen copy that `submit` would stamp. */
  validate(cmd: unknown): Result<C, CommandError> {
    return checkCommand<C>(cmd, this.kinds);
  }

  /** Stamps and queues a live command. Throws `KernelError('range')` if it is invalid. */
  submit(cmd: C, receivedAt: SimTime): StampedCommand<C> {
    requireRange(Number.isSafeInteger(receivedAt) && receivedAt >= 0, `receivedAt must be a non-negative safe integer: ${receivedAt}`);
    if (receivedAt < this.#lastReceivedAt) {
      throw new KernelError('state', `receivedAt went backwards (${receivedAt} < ${this.#lastReceivedAt})`);
    }
    const checked = this.validate(cmd);
    if (!checked.ok) throw new KernelError('range', `invalid command: ${checked.error.message}`);
    const stamped: StampedCommand<C> = Object.freeze({ applyAt: simTime(receivedAt + 1), cseq: this.#nextCseq, cmd: checked.value });
    this.#lastReceivedAt = receivedAt;
    this.#push(stamped);
    this.#log?.append(stamped);
    return stamped;
  }

  /** Queues an already-stamped command (replay). It must continue the sequence. */
  enqueue(stamped: StampedCommand<C>): void {
    if (stamped.cseq !== this.#nextCseq) {
      throw new KernelError('state', `replayed command cseq ${stamped.cseq} does not continue the sequence (expected ${this.#nextCseq})`);
    }
    if (!(Number.isSafeInteger(stamped.applyAt) && stamped.applyAt >= 1 && stamped.applyAt >= this.#lastApplyAt)) {
      throw new KernelError('state', `replayed command applyAt ${stamped.applyAt} is out of order`);
    }
    const checked = this.validate(stamped.cmd);
    if (!checked.ok) throw new KernelError('range', `invalid replayed command: ${checked.error.message}`);
    this.#lastReceivedAt = Math.max(this.#lastReceivedAt, stamped.applyAt - 1);
    this.#push(Object.freeze({ applyAt: stamped.applyAt, cseq: stamped.cseq, cmd: checked.value }));
  }

  /** `applyAt` of the next queued command, or +Infinity. */
  nextDueTime(): SimTime | number {
    return this.#head < this.#pending.length ? (this.#pending[this.#head] as StampedCommand<C>).applyAt : Infinity;
  }

  /** Removes and returns the commands due at `t`, in `cseq` order. */
  takeDue(t: SimTime): readonly StampedCommand<C>[] {
    const next = this.nextDueTime();
    if (next < t) throw new KernelError('state', `command due at ${next} was not applied before ${t}`);
    const out: StampedCommand<C>[] = [];
    while (this.#head < this.#pending.length) {
      const c = this.#pending[this.#head] as StampedCommand<C>;
      if (c.applyAt !== t) break;
      out.push(c);
      this.#head += 1;
      this.#applied += 1;
    }
    if (this.#head === this.#pending.length) {
      this.#pending = [];
      this.#head = 0;
    }
    return Object.freeze(out);
  }

  /** Commands taken by `takeDue` so far (the command cursor). */
  get applied(): number {
    return this.#applied;
  }

  /**
   * Digest for the state hash (a `HashContributor` for the host): the command cursor, i.e. how many
   * commands have been applied. Commands still queued are deliberately excluded: a replay holds the
   * whole future log in its queue while the live run has not received those commands yet, and both
   * must hash equal (D1). What applied commands did is covered by the stores they changed.
   */
  hash(): number {
    return xxhash32(f64leBytes([this.#applied]));
  }

  /** The queue state between instants (snapshot form): counters and the commands not yet applied. */
  exportState(): CommandQueueState<C> {
    return {
      nextCseq: this.#nextCseq,
      lastReceivedAt: this.#lastReceivedAt,
      lastApplyAt: this.#lastApplyAt,
      applied: this.#applied,
      pending: this.#pending.slice(this.#head),
    };
  }

  /**
   * Validates `s` against this queue's kinds and the instant `now` the snapshot was taken at, and
   * returns a function that installs it (nothing changes before that call). Throws
   * `KernelError('range')` unless: counters are safe integers; the queued commands continue the
   * applied ones (`cseq` from `applied` to `nextCseq − 1`); they are in `applyAt` order and all due
   * after `now` (a command due at or before `now` would already have been applied); and every command
   * is valid for this queue.
   */
  prepareRestore(s: CommandQueueState<C>, now: number): () => void {
    const bad = (m: string): never => {
      throw new KernelError('range', `command queue snapshot: ${m}`);
    };
    for (const v of [s.nextCseq, s.lastReceivedAt, s.lastApplyAt, s.applied, now]) if (!Number.isSafeInteger(v) || v < 0) bad(`invalid counter ${v}`);
    if (s.nextCseq !== s.applied + s.pending.length) bad(`nextCseq ${s.nextCseq} != applied ${s.applied} + queued ${s.pending.length}`);
    const pending: StampedCommand<C>[] = [];
    let prevApply = 0;
    s.pending.forEach((c, k) => {
      if (c.cseq !== s.applied + k) bad(`queued command ${k} has cseq ${c.cseq}`);
      if (!Number.isSafeInteger(c.applyAt) || c.applyAt <= now || c.applyAt < prevApply) bad(`queued command ${c.cseq} has applyAt ${c.applyAt}`);
      prevApply = c.applyAt;
      const checked = this.validate(c.cmd);
      if (!checked.ok) bad(`queued command ${c.cseq}: ${checked.error.message}`);
      else pending.push(Object.freeze({ applyAt: c.applyAt, cseq: c.cseq, cmd: checked.value }));
    });
    const last = pending[pending.length - 1];
    if (last !== undefined ? s.lastApplyAt !== last.applyAt : s.lastApplyAt > now) bad(`lastApplyAt ${s.lastApplyAt} is inconsistent`);
    if (s.nextCseq > 0 && s.lastReceivedAt < s.lastApplyAt - 1) bad(`lastReceivedAt ${s.lastReceivedAt} is before lastApplyAt − 1`);
    return () => {
      this.#pending = pending;
      this.#head = 0;
      this.#nextCseq = s.nextCseq;
      this.#lastReceivedAt = s.lastReceivedAt;
      this.#lastApplyAt = s.lastApplyAt;
      this.#applied = s.applied;
    };
  }

  #push(c: StampedCommand<C>): void {
    this.#pending.push(c);
    this.#nextCseq = c.cseq + 1;
    this.#lastApplyAt = c.applyAt;
  }
}
