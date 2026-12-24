/**
 * The paced host (SIMULATION §2.2, §6; ARCHITECTURE §6.10): one `Simulation`, a `Pacer`, save
 * slots and the protocol boundary. It reads wall time only through an injected `WallClock`, so the
 * same code runs under a simulated clock in tests, under Node timers (`NodeHost`) and, in PR I,
 * inside the browser worker.
 *
 * Client commands are validated with `protocol.validateCommand`:
 * - `setSpeed`, `pause`, `resume` act on the pacer at once; they are never stamped, queued or
 *   logged and never change the state hash.
 * - `save` captures a snapshot (with the command log) into a slot; `load` restores a slot into a
 *   freshly built simulation that replaces the current one. Neither enters the command log
 *   (plan §9.5 H7): saving changes no state, and after a load the log is the one saved in the
 *   snapshot (every domain command since the run's start), which later commands extend.
 * - Any other kind is a domain command: stamped `applyAt = now + 1` (D1), logged, applied.
 * - While a save or load is in progress, domain commands, `save` and `load` are refused with
 *   `busy` (nothing is queued or logged); time control stays available (plan §9.5 H15).
 */
import { DetMap, err, ok, type Result } from '@cityscape/kernel';
import { isHostCommand, validateCommand, type ProtocolError, type SpeedPreset } from '@cityscape/protocol';
import { Pacer, type PacerOptions, type SliceResult } from './pacing.js';
import { Simulation, type RestoreSimulationOptions, type SimTelemetry, type WallBudget } from './simulation.js';
import type { DomainModule } from '@cityscape/contracts';

/** Monotonic wall-clock milliseconds. */
export interface WallClock {
  now(): number;
}

export interface SaveSlots {
  get(slot: string): Uint8Array | undefined;
  put(slot: string, bytes: Uint8Array): void;
}

/** In-memory slots (Phase 0; IndexedDB and files arrive with the browser and CLI hosts). */
export class MemorySlots implements SaveSlots {
  readonly #slots = new DetMap<string, Uint8Array>();
  get(slot: string): Uint8Array | undefined {
    return this.#slots.get(slot);
  }
  put(slot: string, bytes: Uint8Array): void {
    this.#slots.set(slot, bytes.slice());
  }
}

export interface PacedHostOptions extends PacerOptions {
  readonly wall: WallClock;
  /** Builds fresh domain modules for a load (modules hold state, so each simulation needs its own). */
  readonly modules: () => readonly DomainModule[];
  /** Options for simulations created by `load`. */
  readonly restoreOptions?: RestoreSimulationOptions;
  /** Wall ms one slice may spend simulating (default 6, of an 8 ms slice). */
  readonly sliceBudgetMs?: number;
  readonly slots?: SaveSlots;
}

export type CommandOutcome =
  | { readonly k: 'time-control'; readonly speed: SpeedPreset; readonly paused: boolean }
  | { readonly k: 'saved'; readonly slot: string; readonly bytes: number }
  | { readonly k: 'loaded'; readonly slot: string; readonly now: number }
  | { readonly k: 'queued'; readonly applyAt: number; readonly cseq: number };

export type HostError = ProtocolError | { readonly code: 'no-such-slot' | 'load-failed' | 'busy'; readonly path: string; readonly message: string };

export interface HostTelemetry {
  readonly sim: SimTelemetry;
  readonly speed: SpeedPreset;
  readonly paused: boolean;
  readonly achievedSpeed: number;
  readonly speedLimited: boolean;
  readonly slices: number;
}

export class PacedHost {
  readonly pacer: Pacer;
  readonly slots: SaveSlots;
  readonly #wall: WallClock;
  readonly #opts: PacedHostOptions;
  readonly #budgetMs: number;
  #sim: Simulation;
  #last: number;
  #busy = false;
  #slices = 0;

  constructor(sim: Simulation, opts: PacedHostOptions) {
    this.#sim = sim;
    this.#opts = opts;
    this.#wall = opts.wall;
    this.pacer = new Pacer(opts);
    this.slots = opts.slots ?? new MemorySlots();
    this.#budgetMs = opts.sliceBudgetMs ?? 6;
    this.#last = this.#wall.now();
  }

  get sim(): Simulation {
    return this.#sim;
  }

  /** One pacing slice: simulates the game time owed since the previous slice, within the budget. */
  tick(): SliceResult {
    const now = this.#wall.now();
    const elapsed = Math.max(0, now - this.#last);
    this.#last = now;
    if (this.#busy) return { wallElapsed: elapsed, target: this.#sim.now, advanced: 0, instants: 0, limited: false };
    this.#slices += 1;
    const deadline = now + this.#budgetMs;
    const wall = this.#wall;
    const budget: WallBudget = { left: () => wall.now() < deadline };
    return this.pacer.slice(this.#sim, elapsed, budget);
  }

  /** Handles a command from a client (worker message, CLI, test). */
  async command(value: unknown): Promise<Result<CommandOutcome, HostError>> {
    const v = validateCommand(value, this.#sim.commandKinds);
    if (!v.ok) return v;
    const c = v.value;
    if (!isHostCommand(c)) {
      // While a save or load is in flight the simulation may be replaced: refuse rather than queue
      // a command on a simulation that is about to be discarded (plan §9.5 H15).
      if (this.#busy) return busyError();
      const stamped = this.#sim.submit(c);
      return ok({ k: 'queued', applyAt: stamped.applyAt, cseq: stamped.cseq });
    }
    switch (c.k) {
      case 'setSpeed':
        this.pacer.setSpeed(c.speed);
        return this.#timeControl();
      case 'pause':
        this.pacer.pause();
        return this.#timeControl();
      case 'resume':
        this.pacer.resume();
        this.#last = this.#wall.now();
        return this.#timeControl();
      case 'save':
        return this.#save(c.slot);
      case 'load':
        return this.#load(c.slot);
    }
  }

  #timeControl(): Result<CommandOutcome, HostError> {
    return ok({ k: 'time-control', speed: this.pacer.speed, paused: this.pacer.paused });
  }

  async #save(slot: string): Promise<Result<CommandOutcome, HostError>> {
    if (this.#busy) return busyError();
    this.#busy = true;
    try {
      const bytes = await this.#sim.save({ includeLog: true });
      this.slots.put(slot, bytes);
      return ok({ k: 'saved', slot, bytes: bytes.length });
    } finally {
      this.#busy = false;
    }
  }

  async #load(slot: string): Promise<Result<CommandOutcome, HostError>> {
    if (this.#busy) return busyError();
    const bytes = this.slots.get(slot);
    if (bytes === undefined) return err({ code: 'no-such-slot', path: '$.slot', message: `no save in slot '${slot}'` });
    this.#busy = true;
    try {
      const r = await Simulation.restore(bytes, this.#sim.config, this.#opts.modules(), this.#opts.restoreOptions ?? {});
      if (!r.ok) return err({ code: 'load-failed', path: '$.slot', message: `${r.error.code}: ${r.error.message}` });
      this.#sim = r.value;
      const paused = this.pacer.paused;
      this.pacer.pause();
      if (!paused) this.pacer.resume();
      this.#last = this.#wall.now();
      return ok({ k: 'loaded', slot, now: r.value.now });
    } finally {
      this.#busy = false;
    }
  }

  telemetry(): HostTelemetry {
    return Object.freeze({
      sim: this.#sim.telemetry(),
      speed: this.pacer.speed,
      paused: this.pacer.paused,
      achievedSpeed: this.pacer.achievedSpeed(),
      speedLimited: this.pacer.speedLimited,
      slices: this.#slices,
    });
  }
}

function busyError(): Result<never, HostError> {
  return err({ code: 'busy', path: '$', message: 'a save or load is in progress' });
}
