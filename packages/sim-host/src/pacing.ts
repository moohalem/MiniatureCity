/**
 * The pacing loop (SIMULATION §2.2). The host, not the simulation, decides how much game time to
 * simulate per wall-clock millisecond:
 *
 * ```
 * owed  += wallElapsed × speed
 * target = now + min(owed, maxBacklog)          (whole ms)
 * sim.advanceTo(target, sliceBudget)            (stops early if the budget is used up)
 * owed  -= (sim.now − before)
 * if owed > maxBacklog: owed = maxBacklog; report "speed limited"
 * ```
 *
 * The simulation only ever sees instants, so pacing (speed, pause, budgets, slow machines) changes
 * how fast game time passes, never what happens in it (SD-1, SD-4). The pacer reads no clock
 * itself: callers pass the wall time elapsed, so it is testable with a simulated clock.
 */
import { requireRange, type SimTime } from '@cityscape/kernel';
import { SPEED_PRESETS, type SpeedPreset } from '@cityscape/protocol';
import type { AdvanceResult, WallBudget } from './simulation.js';

/** SIMULATION §2.3: 5× is the default speed. */
export const DEFAULT_SPEED: SpeedPreset = 5;
/** Backlog limit in wall ms of owed game time (maxBacklog = speed × this). */
export const DEFAULT_MAX_BACKLOG_WALL_MS = 250;
/** Window over which the achieved speed is measured. */
export const DEFAULT_SPEED_WINDOW_MS = 1000;

/** What the pacer drives: a `Simulation`, or anything with the same two members. */
export interface Advanceable {
  readonly now: SimTime;
  advanceTo(target: SimTime, budget?: WallBudget): AdvanceResult;
}

export interface PacerOptions {
  readonly speed?: SpeedPreset;
  readonly maxBacklogWallMs?: number;
  readonly speedWindowMs?: number;
}

export interface SliceResult {
  readonly wallElapsed: number;
  readonly target: SimTime;
  /** Game ms simulated in this slice. */
  readonly advanced: number;
  readonly instants: number;
  /** Owed time exceeded the backlog limit: the machine cannot keep up with the requested speed. */
  readonly limited: boolean;
}

export class Pacer {
  #speed: SpeedPreset;
  #paused = false;
  #owed = 0;
  #limited = false;
  readonly #maxBacklogWallMs: number;
  readonly #windowMs: number;
  readonly #window: { wall: number; game: number }[] = [];

  constructor(opts: PacerOptions = {}) {
    this.#speed = checkSpeed(opts.speed ?? DEFAULT_SPEED);
    this.#maxBacklogWallMs = opts.maxBacklogWallMs ?? DEFAULT_MAX_BACKLOG_WALL_MS;
    this.#windowMs = opts.speedWindowMs ?? DEFAULT_SPEED_WINDOW_MS;
    requireRange(Number.isFinite(this.#maxBacklogWallMs) && this.#maxBacklogWallMs > 0, 'maxBacklogWallMs must be positive');
    requireRange(Number.isFinite(this.#windowMs) && this.#windowMs > 0, 'speedWindowMs must be positive');
  }

  get speed(): SpeedPreset {
    return this.#speed;
  }
  get paused(): boolean {
    return this.#paused;
  }
  /** Game ms owed (not yet simulated). */
  get owed(): number {
    return this.#owed;
  }
  /** Game ms of backlog allowed at the current speed. */
  get maxBacklog(): number {
    return this.#speed * this.#maxBacklogWallMs;
  }
  /** The last slice could not keep up. */
  get speedLimited(): boolean {
    return this.#limited;
  }

  setSpeed(speed: SpeedPreset): void {
    this.#speed = checkSpeed(speed);
    this.#owed = Math.min(this.#owed, this.maxBacklog);
  }
  /** Stops game time. Owed time is dropped, so resuming does not jump ahead. */
  pause(): void {
    this.#paused = true;
    this.#owed = 0;
    this.#limited = false;
  }
  resume(): void {
    this.#paused = false;
  }

  /** Game ms per wall ms over the last `speedWindowMs` of slices (0 when paused or idle). */
  achievedSpeed(): number {
    let wall = 0;
    let game = 0;
    for (const s of this.#window) {
      wall += s.wall;
      game += s.game;
    }
    return wall > 0 ? game / wall : 0;
  }

  /** Runs one slice: `wallElapsed` wall ms passed since the previous slice. */
  slice(sim: Advanceable, wallElapsed: number, budget?: WallBudget): SliceResult {
    requireRange(Number.isFinite(wallElapsed) && wallElapsed >= 0, `wallElapsed must be a finite non-negative number: ${wallElapsed}`);
    const before = sim.now;
    if (this.#paused) {
      this.#record(wallElapsed, 0);
      return { wallElapsed, target: before, advanced: 0, instants: 0, limited: false };
    }
    this.#owed += wallElapsed * this.#speed;
    const target = Math.floor(before + Math.min(this.#owed, this.maxBacklog)) as SimTime;
    const r = target > before ? sim.advanceTo(target, budget) : { now: before, instants: 0, reachedTarget: true };
    const advanced = r.now - before;
    this.#owed -= advanced;
    this.#limited = this.#owed > this.maxBacklog;
    if (this.#limited) this.#owed = this.maxBacklog;
    this.#record(wallElapsed, advanced);
    return { wallElapsed, target, advanced, instants: r.instants, limited: this.#limited };
  }

  #record(wall: number, game: number): void {
    this.#window.push({ wall, game });
    let total = 0;
    for (const s of this.#window) total += s.wall;
    while (this.#window.length > 1 && total - (this.#window[0]?.wall ?? 0) >= this.#windowMs) total -= this.#window.shift()?.wall ?? 0;
  }
}

function checkSpeed(s: number): SpeedPreset {
  requireRange((SPEED_PRESETS as readonly number[]).includes(s), `speed must be one of ${SPEED_PRESETS.join(', ')}: ${s}`);
  return s as SpeedPreset;
}
