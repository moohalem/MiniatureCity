# bench-results/

Benchmark result files written by `tools/bench` (`cityscape-bench`, PHASE_0_PLAN §7). One JSON file
per run: `bench-results/<machineId>/<YYYY-MM-DD>-<short-sha>.json` (`-dirty` when the working tree
had uncommitted changes).

| Directory | Machine | Committed | Used for |
| --- | --- | --- | --- |
| `reference-m1pro/` | The owner's Apple M1 Pro 16 GB, mains power, other apps closed | yes | Gate pass/fail (G0 and later gates); [E] → [M] values in `PERFORMANCE_STRATEGY.md` |
| `ci-ubuntu-latest/` | GitHub-hosted `ubuntu-latest` runners | `baseline.json`: a commit, not a time | The nightly relative gate (+10%) |
| `local/` | Anything else (default machine id) | no (git-ignored) | Your own runs |

## What a file holds

`kind: cityscape.bench-result`, `format: 1`, the suite, the UTC time, the commit (SHA, dirty
flag), the machine fingerprint (machine id, Node and V8 versions, OS and release, architecture,
CPU model, core count, memory, power source), the method (warm-up, iterations, GC before each
sample) and per bench: deterministic facts (hashes and counts, identical on every sample), timing
statistics per label (min, median, p95, max, mean, cv and the raw samples, in ms), derived
metrics (e.g. µs per instant), GC count and heap delta per sample, and the G0 gates. No paths,
user or host names, or environment variables.

## Recording a baseline

- **Reference (M1 Pro):** `pnpm bench:reference` in a fresh clone at the commit to measure (see
  `docs/implementation/PHASE_0_PLAN.md` §7.3). It refuses on battery, with uncommitted changes or
  off macOS arm64, and writes exactly one file into `reference-m1pro/`.
- **CI runner baseline:** `ci-ubuntu-latest/baseline.json` names a commit. GitHub gives a machine with a different processor from
  night to night (three kinds in seven runs), and one of them is up to a quarter faster than another. So the nightly job
  `bench-baseline` builds that commit and the current one, and runs both on the same machine (`cityscape-bench against`).
  It fails when a metric is more than 10% worse, and is so again in two repetitions. Slowdowns add up against the same commit, so many small ones are found too.
  **Set a new commit only with a reason,** in the file and in the pull request: which metric changed, by how much, and why that is accepted. A change of a bench itself needs a new commit too, because both sides must measure in the same way.
- **Comparing:** `node tools/bench/dist/src/main.js compare <result> --baseline-dir bench-results/<dir>`
  picks the newest baseline recorded on a comparable machine (same CPU model, cores, OS,
  architecture, Node major) and fails when a median or derived metric is more than 10% worse.
