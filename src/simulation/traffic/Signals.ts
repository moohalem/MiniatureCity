/**
 * Two-phase actuated traffic signal (x-axis approaches vs z-axis approaches).
 * green → yellow → all-red → other axis green. A phase holds for at least
 * `MIN_GREEN`, ends early when its approaches are empty and the other axis has
 * demand ("gap-out"), and is forced to end at `MAX_GREEN`. An emergency vehicle
 * approaching on the red axis pre-empts the cycle.
 */
export const SignalColor = { Red: 0, Yellow: 1, Green: 2 } as const;
export type SignalColor = (typeof SignalColor)[keyof typeof SignalColor];

export const MIN_GREEN = 7;
export const MAX_GREEN = 26;
export const YELLOW = 3;
export const ALL_RED = 1.5;

export type SignalStage = 'green' | 'yellow' | 'allred';

export class SignalController {
  /** Axis currently served (0 = x, 1 = z). */
  phase: 0 | 1;
  stage: SignalStage = 'green';
  /** Seconds spent in the current stage. */
  t: number;
  /** Axis requested by an approaching emergency vehicle, or -1. */
  preempt: -1 | 0 | 1 = -1;
  /** Number of completed phase changes, for tests and statistics. */
  switches = 0;

  constructor(
    readonly node: number,
    startPhase: 0 | 1,
    startT: number,
  ) {
    this.phase = startPhase;
    this.t = startT;
  }

  color(axis: 0 | 1): SignalColor {
    if (axis !== this.phase || this.stage === 'allred') return SignalColor.Red;
    return this.stage === 'green' ? SignalColor.Green : SignalColor.Yellow;
  }

  /**
   * @param demand vehicles queued or approaching on each axis (within ~45 m)
   * @param near vehicles close to the stop line on each axis (within ~25 m)
   * @param hold pedestrians are still on a crosswalk served by the current green
   */
  step(dt: number, demand: readonly [number, number], near: readonly [number, number], hold = false): void {
    this.t += dt;
    const other: 0 | 1 = this.phase === 0 ? 1 : 0;
    switch (this.stage) {
      case 'green': {
        const pre = this.preempt;
        // people still crossing keep the green (bounded, in case someone dawdles)
        if (hold && this.t < MAX_GREEN + 30) break;
        if (pre === this.phase) {
          // hold green for the emergency vehicle
          if (this.t > MAX_GREEN) this.t = MAX_GREEN;
          break;
        }
        const preemptOther = pre === other && this.t >= 2;
        const gapOut = this.t >= MIN_GREEN && demand[other] > 0 && near[this.phase] === 0;
        const maxOut = this.t >= MAX_GREEN && demand[other] > 0;
        if (preemptOther || gapOut || maxOut) this.enter('yellow');
        break;
      }
      case 'yellow':
        if (this.t >= YELLOW) this.enter('allred');
        break;
      case 'allred':
        if (this.t >= ALL_RED) {
          this.phase = other;
          this.switches++;
          this.enter('green');
        }
        break;
    }
  }

  private enter(stage: SignalStage): void {
    this.stage = stage;
    this.t = 0;
  }
}
