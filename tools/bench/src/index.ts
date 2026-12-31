/** Benchmark harness and the G0 suite (PHASE_0_PLAN T9.1, T9.2), with the benches of the city. */
export { confirmed, findBaseline, HELP, main, referencePreflight, runSuite, stabilityReport, summary, UsageError, type Io } from './cli.js';
export { bestOf, compareResults, DEFAULT_THRESHOLD, formatComparison, type Comparison, type CompareVerdict, type MetricDelta } from './compare.js';
export { evaluateGates, GATES, metricValue, REFERENCE_MACHINE_ID, type Gate, type GateResult } from './gates.js';
export { gcExposed, NondeterministicBench, runBench, type Bench, type BenchResult, type Derived, type Fact, type Facts, type Method, type Sample, type SampleTimer } from './harness.js';
export { commitInfo, comparableKey, MACHINE_ID_PATTERN, machineInfo, powerSource, type CommitInfo, type MachineInfo, type PowerSource } from './machine.js';
export { parseBenchFile, RESULT_FORMAT, RESULT_KIND, resultFileName, type BenchFile } from './result.js';
export { median, quantile, summarize, type Stats } from './stats.js';
export { CHARACTERS, cityBenches, eventsBench, generatedCityBench, generatedCityBenches, LARGE, loadLarge, loadMedium, townBenches } from './suites/city.js';
export { createChainDomain, createWideDomain, WIDE_ROW, wideRawBytes } from './suites/fixtures.js';
export { advanceEquivalenceBench, advanceSparseBench, G0_SIZES, hashBench, rngBench, schedBench, SMOKE_SIZES, snapshotBench, suite, SUITE_NAMES, toyBench, type G0Sizes, type SuiteName } from './suites/g0.js';
