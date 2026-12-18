/**
 * `NodeHost` (ADR-003, T6.4): runs a `PacedHost` on Node's event loop. This adapter is one of the
 * only places in the simulation stack that reads wall time or uses host timers (lint enforces it,
 * plan §9.5 H9). Everything it drives is deterministic; it only decides *when* slices run.
 */
import type { Simulation } from './simulation.js';
import { PacedHost, type PacedHostOptions, type WallClock } from './host.js';

// Host globals, declared locally so the rest of the package keeps the ES-only library (no DOM or
// Node type packages in src/). They exist in Node ≥ 24 and in browsers and workers.
declare const performance: { now(): number };
declare function setTimeout(fn: () => void, ms: number): unknown;
declare function clearTimeout(handle: unknown): void;

/** `performance.now()`: monotonic wall milliseconds. */
export const SYSTEM_WALL_CLOCK: WallClock = Object.freeze({ now: () => performance.now() });

export interface NodeHostOptions extends Omit<PacedHostOptions, 'wall'> {
  /** Defaults to `SYSTEM_WALL_CLOCK`. */
  readonly wall?: WallClock;
  /** Wall ms between slices (default 8, SIMULATION §2.2). */
  readonly sliceMs?: number;
}

export class NodeHost extends PacedHost {
  readonly #sliceMs: number;
  #timer: unknown = undefined;
  #running = false;

  constructor(sim: Simulation, opts: NodeHostOptions) {
    super(sim, { ...opts, wall: opts.wall ?? SYSTEM_WALL_CLOCK });
    this.#sliceMs = opts.sliceMs ?? 8;
  }

  get running(): boolean {
    return this.#running;
  }

  /** Starts the slice loop. */
  start(): void {
    if (this.#running) return;
    this.#running = true;
    this.tick();
    this.#schedule();
  }

  /** Stops the slice loop after the current slice. */
  stop(): void {
    this.#running = false;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #schedule(): void {
    if (!this.#running) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      if (!this.#running) return;
      this.tick();
      this.#schedule();
    }, this.#sliceMs);
  }
}
