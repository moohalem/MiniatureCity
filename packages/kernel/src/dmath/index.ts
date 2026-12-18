/**
 * Deterministic math for simulation code (SIMULATION_DESIGN.md §7.3, ADR-009).
 *
 * `Math.sin`, `Math.exp` and friends are not specified bit-exactly across engines, so L0–L2 code
 * must use these instead (lint-enforced). They use only IEEE-754 basic operations and integer
 * bit manipulation, so every engine produces the same bits. Accuracy: within 2 ulp of `Math.*`
 * over the tested domains (see packages/kernel/test/dmath*.test.ts). Every NaN result is the
 * canonical quiet NaN 0x7ff8000000000000 on every CPU (see below).
 *
 * `sqrt`, `abs`, `floor`, `ceil`, `round`, `trunc`, `min`, `max` are exact or correctly rounded in
 * IEEE-754 and may be used from `Math` directly.
 */
import * as fd from './atan.js';
import * as el from './exp-log.js';
import * as tr from './trig.js';

/*
 * NaN results. IEEE-754 leaves the sign and payload of a NaN created by an invalid operation
 * (Inf - Inf, 0 / 0, ...) to the hardware: x86-64 SSE produces 0xfff8000000000000, ARM64 (Apple
 * silicon) produces 0x7ff8000000000000. JavaScript engines pass those bits through unchanged, so
 * the FDLIBM ports alone are only bit-identical on one CPU family. Every function below therefore
 * returns the canonical quiet NaN, the bits of the `NaN` literal (0x7ff8000000000000), whenever its
 * result is NaN, whatever NaN its input carried. Finite and infinite results are untouched.
 */
const canon = (r: number): number => (Number.isNaN(r) ? NaN : r);

export const sin = (x: number): number => canon(tr.sin(x));
export const cos = (x: number): number => canon(tr.cos(x));
export const tan = (x: number): number => canon(tr.tan(x));
export const exp = (x: number): number => canon(el.exp(x));
export const log = (x: number): number => canon(el.log(x));
export const pow = (x: number, y: number): number => canon(el.pow(x, y));
export const atan = (x: number): number => canon(fd.atan(x));
export const atan2 = (y: number, x: number): number => canon(fd.atan2(y, x));
