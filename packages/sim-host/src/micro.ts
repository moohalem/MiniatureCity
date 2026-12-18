/**
 * Micro participants (SIMULATION §3.3 rules 3–5 and 8, plan D3). The host does not call mobility
 * directly: any domain with continuous motion registers a participant, and the host runs every
 * participant's `step(t)` and then every `resolveBoundaries(t)`, in registration order, at grid
 * instants `k·TICK` while at least one participant is active.
 *
 * `active()` must depend only on simulation state (stores), which changes only at instants with
 * work. It must not depend on `clock.now` crossing a boundary on its own: the host may create
 * empty instants at pacing targets, and a participant that turned active there would make the
 * run depend on wall-clock pacing. Activate from an event or command instead (the toy domain's
 * window events show the pattern).
 */
import type { SimTime } from '@cityscape/kernel';

export interface MicroParticipant {
  /** At least one micro entity exists, or a materialisation is pending. */
  active(): boolean;
  /** Integrates micro state over `[t − TICK, t]`. */
  step(t: SimTime): void;
  /** Hand-overs at the micro boundary (materialisation happens only here, on grid instants). */
  resolveBoundaries(t: SimTime): void;
}
