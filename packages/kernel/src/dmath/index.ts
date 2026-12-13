/**
 * Deterministic math for simulation code (SIMULATION_DESIGN.md §7.3, ADR-009).
 *
 * `Math.sin`, `Math.exp` and friends are not specified bit-exactly across engines, so L0–L2 code
 * must use these instead (lint-enforced). They use only IEEE-754 basic operations and integer
 * bit manipulation, so every engine produces the same bits. Accuracy: within 2 ulp of `Math.*`
 * over the tested domains (see packages/kernel/test/dmath*.test.ts).
 *
 * `sqrt`, `abs`, `floor`, `ceil`, `round`, `trunc`, `min`, `max` are exact or correctly rounded in
 * IEEE-754 and may be used from `Math` directly.
 */
export { sin, cos, tan } from './trig.js';
export { exp, log, pow } from './exp-log.js';
export { atan, atan2 } from './atan.js';
