import fc from 'fast-check';

// Property-test depth is set per tier: PR runs use the default, nightly raises FC_NUM_RUNS.
// A failing run prints its seed and path, so any failure can be replayed exactly.
fc.configureGlobal({ numRuns: Number(process.env['FC_NUM_RUNS'] ?? '1000') });
