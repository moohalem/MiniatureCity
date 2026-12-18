/**
 * @cityscape/determinism-diff (SIMULATION_DESIGN.md §7.4; PHASE_0_PLAN.md T7.2): diagnoses two
 * diverging runs from their run records, and bisects by game time with probes.
 */
export { between, bisectTime, type BisectResult, type Prober } from './bisect.js';
export { main, USAGE, type Io } from './cli.js';
export { commonCheckpoints, diagnose, localise, missingMinutes, type Diagnosis, type HashPair, type Level, type Localisation, type Verdict } from './diagnose.js';
export { commandProber, liveProbes, ProbeError } from './probe.js';
export { clock, formatLocalisation, formatReport, hex } from './report.js';
