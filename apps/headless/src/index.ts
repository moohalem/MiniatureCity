/**
 * @cityscape/headless (SIMULATION_DESIGN.md §10; PHASE_0_PLAN.md T7.1): the headless CLI as a
 * library, for tests and tools.
 */
export { HELP, main } from './cli.js';
export { BENCH_SUITES, cmdBench, median, type BenchSuite } from './cmd-bench.js';
export { cmdProbe, parseTimes } from './cmd-probe.js';
export { cmdRun, runSummary } from './cmd-run.js';
export { cmdVerify, formatReport, verifyDeterminism, type CheckDivergence, type CheckResult, type VerifyOptions, type VerifyReport } from './cmd-verify.js';
export { cliEntry, liveChildren, runNode, type ChildResult } from './children.js';
export { UsageError } from './errors.js';
export { injectFault, parseFault, type Fault, type FaultSpec } from './fault.js';
export type { Io } from './io.js';
export { clock, compareTrails, hex, PRODUCER, recordHeader, recordText, TrailRecorder, type TrailDivergence } from './record.js';
export { buildRun, DEFAULT_SEED, parseSpec, specArgs, specConfig, specModules, type BuiltRun, type RunSpec } from './spec.js';
