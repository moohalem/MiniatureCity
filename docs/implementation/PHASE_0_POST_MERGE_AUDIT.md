# Phase 0 post-merge audit

Audited commit: **`e1df62a1d3113dadfe3c72c4321065e21c079c91`** on `v3-development` (merge of PR #12,
PR J). Audit date: 2026-12-19 (UTC). Scope: PHASE_0_PLAN.md §8 acceptance criteria, T9.1/T9.2, gate
G0, determinism and save/load guarantees, architecture boundaries, and the two operational items left
open by `PHASE_0_REPORT.md` §4.1.

**Recommendation: READY WITH DOCUMENTED OPERATIONAL FOLLOW-UPS** (§6). Every Phase 0 acceptance
criterion has passing evidence on the merged commit. What remains is operational (the CI-runner
benchmark baselines, the first *scheduled* nightly) plus two owner decisions about kernel hardening
that were already open before the merge. No acceptance criterion is waived.

---

## 1. Repository state

| Check | Result | How it was checked |
| --- | --- | --- |
| `v3-development` head | `e1df62a` (PR #12 squash merge, parent `3f7f4c0`) | `git fetch` + checkout of `origin/v3-development`; local branch was already at the remote head (fast-forward not needed) |
| Merge content equals the reviewed PR J head | Yes: `git diff 858cbb5 e1df62a` is empty | Fetched `claude/phase-0-pr-j-benchmarks` (head `858cbb5`) |
| PRs A–J integrated | Yes. Merge commits of PR #3 `40a8bfc`, #4 `20e6979`, #5 `43ce1c9`, #6 `8fe432c`, #7 `e006b89`, #8 `db5f2ea`, #9 `0c47830`, #10 `f6b7138`, #11 `3f7f4c0`, #12 `e1df62a` are all ancestors of `e1df62a`; PR #1 (spec) `e701c98` and PR #2 (plan) `7cc30e8` too | `git merge-base --is-ancestor`; `GET /pulls?state=all` shows #1–#12 merged into `v3-development` |
| Working tree clean | Yes, before and after the full verification run (build output and `bench-results/local/` are git-ignored) | `git status --short` empty |
| Phase 0 report present | `docs/implementation/PHASE_0_REPORT.md` | |
| M1 Pro reference present | `bench-results/reference-m1pro/2026-12-18-ccf4a86.json` | |
| CI-runner baseline present | **No.** `bench-results/ci-ubuntu-latest/` holds only `.gitkeep` | `git ls-files bench-results` |
| Reference still represents the merged code | Yes. `ccf4a86 → 858cbb5` changes only docs, the reference JSON, `tools/bench/src/compare.ts` (comparison logic, not measurement), bench tests, one property-test timeout and `vitest.config.ts` timeouts; no kernel, sim-host, testkit or bench-suite source | `git diff --stat ccf4a86 858cbb5` |
| `assets/` and `docs/v2-audit/` unchanged | Yes: last commit touching either is `185f51e` (the V3 start) | `git log -- assets docs/v2-audit` |
| Tag `v3.0.0-alpha.0` | **Does not exist** (only `v2.0-final`); no releases | `git ls-remote --tags`, `GET /git/refs/tags`, `GET /releases` |
| Default branch | `v3-development` | `GET /repos/moohalem/MiniatureCity` |

No history was rewritten and nothing was force-pushed.

## 2. Verification run on the merged commit

### 2.1 Local run (this audit)

Environment: cloud container, Intel Xeon @ 2.30 GHz, 4 cores, Linux x64; Node **v24.24.0**
(downloaded from nodejs.org because the container ships Node 22; `.node-version` says 24); pnpm
12.29.0 via corepack (from `packageManager`); Chromium 160 from the pre-installed Playwright browsers
(`PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome`; CI runs
`playwright install` instead). All commands from the repository root at `e1df62a`.

| # | Check | Command | Result | Wall time |
| --- | --- | --- | --- | --- |
| 1 | Install (frozen lockfile) | `pnpm install --frozen-lockfile` | **pass** (188 packages; lockfile passes supply-chain policy) | 4 s |
| 2 | TypeScript build + Vite bundles | `pnpm build` | **pass** | 1 s (TS 7) + bundles |
| 3 | Lint | `pnpm lint` | **pass** (0 warnings allowed) | 4 s |
| 4 | Dependency rules | `pnpm deps` | **pass**: no violations, 193 modules, 547 dependencies | 1 s |
| 5 | Unit + property tests with coverage thresholds | `pnpm test:coverage` | **pass**: 44 files, **492/492 tests**; thresholds (≥ 90 % lines per package) met; overall lines 98.91 %, statements 96.95 %, branches 87.89 %, functions 97.01 % | 71 s |
| 6 | Guard-rail fixtures (A0-4) | `node tools/checks/dist/src/cli.js` | **pass**: 49/49 fixtures behave as declared (19 ESLint, 30 depcruise) | 1 s |
| 7 | Determinism, PR tier (A0-1) | `node apps/headless/dist/src/main.js verify --determinism --hours 2` | **PASS**: same-process (120), cross-process (240), save/load at d1 01:00:12.345 (120 minute hashes); final `cb2d7b38` | 2 s |
| 8 | Determinism, nightly parameters | `node apps/headless/dist/src/main.js verify --determinism --hours 72 --save-at 2160 --timeout 3000` | **PASS**: same-process (4320), cross-process (8640), save/load at d2 12:00:12.345 (4320); final `95a7bd03` | 71 s |
| 9 | Long property tests | `pnpm test:property:long` (`FC_NUM_RUNS=100000`) | **pass**: 5 files, 16/16 | 202 s |
| 10 | Browser harness (PR tier) | `pnpm test:e2e` | **pass**: 7/7 (A0-5 clock 1×/5×/600× within ±10 %, pause/resume; sim off the page thread; dmath golden bits in Chromium; golden snapshot restore in Chromium; worker skeleton; Node-vs-Chromium 10k agents × 120 game minutes; divergence self-test) | 13 s |
| 11 | Chrome determinism, 3 game days (P0-9 parameters) | `CHROME_DETERMINISM_MINUTES=4320 CHROME_DETERMINISM_AGENTS=10000 CHROME_DETERMINISM_TIMEOUT_MS=3000000 pnpm exec playwright test --project chrome-determinism` | **pass**: 2/2; 4320 minute hashes identical, Chromium worker 15.4 s wall | 36 s |
| 12 | Benchmark smoke | `pnpm bench:smoke --machine-id ci-ubuntu-latest --out bench-results/local/smoke.json` | **pass** (runs; smoke carries no gate by design) | 2 s |
| 13 | Comparator with no baseline | `node tools/bench/dist/src/main.js compare bench-results/local/smoke.json --baseline-dir bench-results/ci-ubuntu-latest` | **exit 3, NOT-COMPARABLE** ("no smoke baseline … recorded on a comparable machine"), as designed: not a pass | <1 s |

Not run locally: the full G0 suite (it ran in the nightly, §2.3; container timings are not decisive
anyway) and the 10⁸-draw RNG battery and 10⁷-sample dmath run (they ran in the nightly, §2.3).

### 2.2 CI on the merge push

Run [50414817337](https://github.com/moohalem/MiniatureCity/actions/runs/50414817337) (`ci`,
push, `e1df62a`): **success**. Jobs `build · lint · deps · tests · guard-rail fixtures` (includes
`pnpm test:coverage`, the checks CLI, 2-game-hour determinism and the bench smoke) and
`browser harness (Playwright)`: both success. Smoke runner CPU: Intel Xeon Platinum 8573C.

### 2.3 Nightly tier on the merged commit

The nightly workflow had never run on a commit that includes PR J (the only earlier run,
[50408042213](https://github.com/moohalem/MiniatureCity/actions/runs/50408042213), tested
`3f7f4c0` and failed the macOS dmath golden test and two Linux long property tests, both fixed in
PR J). This audit dispatched it manually on `v3-development` (`workflow_dispatch`; no setting was
changed): run [50415593798](https://github.com/moohalem/MiniatureCity/actions/runs/50415593798),
`e1df62a`, **conclusion: success**.

| Job | Result | Detail |
| --- | --- | --- |
| long property tests (ubuntu-latest) | success | unit 476/476; property 100k runs, 5/5 files |
| long property tests (macos-latest, arm64) | success | unit 476/476 including `dmath-golden` (the K12 NaN fix holds on ARM CI); property 5/5 files |
| RNG battery, 10⁸ draws, rotating seed (A0-3) | success | seed `50415593798`, 6/6; dmath 10⁷ samples per function: pass |
| determinism, 3 game days (A0-1, SD-2 Node, SD-3) | success | 4320 / 8640 / 4320 minute hashes; final `95a7bd03` (identical to the local run on a different CPU) |
| Chrome determinism, 3 game days (SD-2, **P0-9**) | success | 10k agents, 4320 game minutes, Chromium worker 14.0 s wall; self-test 1/1 |
| G0 benchmarks, +10 % relative gate | **job success, gate not evaluated** | Runner CPU Intel Xeon Platinum 8573C. Informational G0: sched 976 ms, 0.816 µs/instant, save 1266 ms, load 404 ms (all within [T], not decisive). `compare` → **NOT-COMPARABLE**, exit 3, "no g0 baseline … recorded on a comparable machine"; the job turns exit 3 into a green job with a notice. Artifact `bench-g0` (id 17279366587) kept until 2027-01-18 |

The green `bench-g0` job is **not** a passing performance gate: no comparison took place (§4.2).

## 3. Acceptance traceability

Status values: **Complete**, **Complete with documented limitation**, **Operationally pending**,
**Not complete**.

### 3.1 Plan §8 acceptance criteria

| Criterion | Evidence | Status | Remaining action |
| --- | --- | --- | --- |
| **A0-1** `verify --determinism`, toy domain 10k agents, 2 processes, save/load mid-run | CI run 50414817337 (2 game hours); local §2.1 #7–#8; nightly 50415593798 (3 game days, save at d2 12:00) | **Complete** | None |
| **A0-2** 10⁶ events drain ≤ 1.5 s on the M1 Pro; ordering property tests | Reference JSON: 570.5 ms median (38 % of limit); `scheduler.property.test.ts` in PR tier (local #5) and at 100k runs (local #9, nightly long property on Linux and macOS) | **Complete** | None |
| **A0-3** Keyed RNG passes the §6.3 battery in CI | `rng-battery.test.ts` in every PR run (10⁶ draws); nightly 10⁸ draws, seed 50415593798: pass | **Complete** | None |
| **A0-4** Dependency rules and lint bans enforced; deliberate violations fail CI | `pnpm lint`, `pnpm deps` pass; `tools/checks` 49/49 negative and clean fixtures, in CI and locally | **Complete** | None |
| **A0-5** Worker host 1×/5×/600× with correct achieved speed; pause/resume | `apps/web/e2e/app.spec.ts` (A0-5 test) in CI e2e job and locally | **Complete** | None |
| **P0-6** SD-1, SD-3, SD-4, SD-9, SD-10 on the toy domain | `packages/testkit/test/determinism.test.ts` (SD-1, SD-4, SD-9, SD-10, setSpeed/pause hash-neutral), `packages/testkit/test/save-load.test.ts` (SD-3: random instants, every boundary of a busy stretch, pending commands/recurring/far-queue events, 50k-row round-trip; command-log replay), CLI verify (cross-process + save/load) | **Complete** | None |
| **P0-7** Snapshot reader rejects malformed input without crashing (fuzz) | `packages/kernel/test/snapshot.property.test.ts` (fuzz; 100k runs in nightly long property), `snapshot-format.test.ts` | **Complete** | None |
| **P0-8** ≤ 2 µs per instant; `snapshot-50k` save ≤ 1.5 s / load ≤ 3 s on the M1 Pro | Reference JSON: 0.535 µs, 789.8 ms, 241.1 ms (deflate) | **Complete** | None |
| **P0-9** Node and headless Chrome identical toy hashes over 3 game days (Nightly) | Nightly job `chrome-determinism-3-days`: success on `e1df62a` (run 50415593798, manual dispatch) and on `3f7f4c0` (run 50408042213); local run on `e1df62a` (§2.1 #11) | **Complete**; scheduled trigger **operationally pending** first firing | Confirm the first scheduled run (2026-12-19 19:00 UTC = 2026-12-20 02:00 WIB) is green (§4.1). No repository change needed |
| **P0-10** No package imports `assets/`, V2 code or a not-yet-allowed layer; `assets/` and `docs/v2-audit/` unchanged | `pnpm deps` clean (rules pre-declare all future domain packages); no commit touches either path after `185f51e` | **Complete** | None |
| **P0-11** `PHASE_0_REPORT.md` filed: numbers, gate results, fallbacks, spec updates | Report §2–§5; spec [E]→[M] updates in `PERFORMANCE_STRATEGY.md` §6.2/§10.2/§12 and `SIMULATION_DESIGN.md` §3.4/§8.1 | **Complete with documented limitation** | §4.1 of the report was stale after the default-branch switch and said P0-9 was open; corrected in this PR (§5). No numbers changed |

### 3.2 T9.1, T9.2 and G0

| Criterion | Evidence | Status | Remaining action |
| --- | --- | --- | --- |
| **T9.1** Harness stable within ±5 % across 5 runs on one machine | Owner's M1 Pro `cityscape-bench stability --suite g0 --runs 5`: STABLE, largest spread ±2.3 % (report §3.3). Shared container: ±9–40 % (not the reference) | **Complete with documented limitation** | The stability run's JSON files are deleted by design, so the evidence is the owner-reported command output, not a committed file. Optional: keep stability outputs in future gates |
| **T9.2** G0 suite + M1 Pro reference + report with [M] numbers and pass/fail per gate | `tools/bench` suite; reference JSON (preflight: darwin arm64, AC power, clean tree, `--expose-gc`); report §3 | **Complete** | None |
| **G0-sched** ≤ 1500 ms | 570.5 ms [M] | **Complete (PASS)** | None |
| **G0-instant** ≤ 2 µs | 0.535 µs [M] | **Complete (PASS)** | None |
| **G0-save** ≤ 1500 ms (deflate) | 789.8 ms [M] | **Complete (PASS)** | None |
| **G0-load** ≤ 3000 ms (deflate) | 241.1 ms [M] | **Complete (PASS)** | None |
| **Nightly G0 relative gate** (+10 % vs runner baseline; T0.5/D-05, PERF §9, plan §7.2 / K8) | Workflow job exists and runs; comparator returns exit 3 with no baseline; `ci-ubuntu-latest/` empty | **Operationally pending** | Commit runner baselines (§4.2). Until then nightly performance regressions are **not** detected |

### 3.3 Determinism, save/load and architecture guarantees

| Criterion | Evidence | Status | Remaining action |
| --- | --- | --- | --- |
| Same-process, cross-process, paced-vs-headless determinism | §3.1 A0-1, P0-6 | **Complete** | None |
| Node vs Chromium bit equality (dmath golden, state hashes) | e2e `kernel-dmath`, `kernel-snapshot`, chrome-determinism (2 h per PR, 3 days nightly) | **Complete** | None |
| Cross-CPU-family determinism (x86-64 vs ARM64) | Every deterministic bench fact in the M1 Pro reference equals the x86 runs; dmath golden passes on macOS arm64 CI; dmath returns canonical NaN (K12) | **Complete with documented limitation** | A NaN produced *outside* dmath (e.g. `0/0` in domain code) and stored in an f64 column still hashes and snapshots with CPU-dependent sign bits. Owner chose a separate kernel PR to canonicalize NaN in f64 hashing and snapshot encoding, to start on the owner's go (owner decision O2). The toy domain stores no NaN, so no Phase 0 evidence is affected |
| Save/load equivalence (SD-3), save/load never logged, all-or-nothing restore | `save-load.test.ts`, `snapshot-restore.test.ts`, CLI verify | **Complete** | None |
| Command-log replay equals live run | `save-load.test.ts` "live commands versus command-log replay" | **Complete with documented limitation** | F11 (plan §9.3): kernel `checkCommand` accepts `-0`, canonical JSON writes `0`. Mitigated: the protocol boundary refuses `-0` and snapshot capture refuses commands containing it, so no UI/worker path can produce a divergent log today. Kernel-level fix awaits the owner's decision (O3) |
| Layer boundaries and dependency restrictions (ARCH §5, ADR-001) | depcruise full layer graph incl. future packages, cycle ban, `ports.ts`-only cross-domain, `testkit` only from tests/apps/tools; ESLint L0–L2 determinism bans; 49 fixtures | **Complete** | None |
| Architecture decisions | ADR-001…029 all **Proposed** in `ARCHITECTURAL_DECISIONS.md`; D1–D8 approved and recorded; this audit changes neither | Not a Phase 0 criterion | Owner decision O4 (accept ADRs or keep Proposed) |
| Out-of-scope boundary (plan §1, R5) | No domain, rendering or worldgen packages exist; `apps/web` is DOM text only | **Complete** | None |

### 3.4 Not completed

None. No Phase 0 acceptance criterion is failing or unevidenced.

## 4. Operational items

### 4.1 P0-9: is the 3-game-day Node-vs-Chrome nightly activated?

**Yes, and no repository change is required.**

- Default branch is `v3-development` (switched 2026-12-18). GitHub runs `schedule` triggers only
  from the default branch's workflow file.
- `nightly.yml` is registered and `active` (workflow id 459827695); trigger `cron: '0 19 * * *'`
  (19:00 UTC = 02:00 Asia/Jakarta) plus `workflow_dispatch`; every job checks out
  `ref: v3-development`.
- GitHub registered the workflow at 2026-12-18 22:46 UTC, after that day's 19:00 slot, so **no
  scheduled run has happened yet**. The first is due **2026-12-19 19:00 UTC** (2026-12-20 02:00 WIB);
  GitHub may delay scheduled runs at busy times.
- The job itself is proven on the merged commit by the manual run 50415593798 (§2.3).
- Caveat for later: GitHub disables scheduled workflows in a public repository after 60 days without
  repository activity; re-enable from the Actions tab if that ever happens.

Remaining action: look at the first scheduled run (Actions → nightly, event `schedule`) and confirm
`Chrome determinism, 3 game days` is green. Nothing else.

### 4.2 Nightly G0 relative gate: is there a CI-runner baseline?

**No.** `bench-results/ci-ubuntu-latest/` contains only `.gitkeep`, so the comparator cannot make a
meaningful comparison: it returns exit 3 (NOT-COMPARABLE) and the job passes with a notice. That is
the designed behaviour (K8), and it is **not** a passing performance gate.

A second finding makes one baseline insufficient. The comparator only compares results from the same
CPU model, core count, OS, architecture and Node major (K8), and `ubuntu-latest` runners rotate CPU
models. The last nine runs of this repository landed on four different CPUs:

| CPU model (4 cores, linux x64, Node 24) | Runs seen |
| --- | --- |
| Intel Xeon Platinum 8573C | 50414817337, 50410951497, 50403851272, nightly 50415593798 |
| AMD EPYC 9V45 96-Core | 50414149737, 50411939229 |
| AMD EPYC 7763 64-Core | 50412428061, 50407854314 |
| Intel Xeon 6975P-C | 50399588086 |

So a single committed baseline gates only the nights that land on that CPU; the others stay
NOT-COMPARABLE.

**Procedure to establish the baselines** (owner, from the server clone where `gh` is authenticated;
the cloud session cannot download artifacts because the artifact storage host is outside its network
allowlist):

1. The first candidate already exists: nightly run 50415593798 on `e1df62a`, Xeon Platinum 8573C.
   Download it before it expires (2027-01-18):
   `gh run download 50415593798 -R moohalem/MiniatureCity -n bench-g0 -D /tmp/bench-g0`
2. Check it is a full, clean G0 result on the merged commit:
   `node -e "const d=require('/tmp/bench-g0/g0.json');console.log(d.suite,d.commit,d.machine)"`
   (expect suite `g0`, commit `e1df62a…`, dirty `false`, machine id `ci-ubuntu-latest`).
3. Name it by the bench-results convention and commit it on a `claude/*` or feature branch through
   a PR into `v3-development` (never directly):
   `cp /tmp/bench-g0/g0.json bench-results/ci-ubuntu-latest/2026-12-19-e1df62a.json`
4. Repeat steps 1–3 for each further CPU model as nightly (or `workflow_dispatch`) runs land on
   it; the job log's `suite g0 · ci-ubuntu-latest · <CPU>` line names the CPU. Aim for at least
   the three models above that cover most runs. Batch them into one PR if convenient.
5. Verify: the next nightly on a covered CPU must print `bench compare: PASS` (or `REGRESSION`)
   instead of `NOT-COMPARABLE`.
6. Replace a baseline only when a deliberate change moves performance, and say so in that PR. A
   change to a bench's deterministic facts (its workload) makes the old baseline incompatible, which
   reports NOT-COMPARABLE rather than passing.

The M1 Pro reference (`bench-results/reference-m1pro/`) stays separate: it decides the absolute G0
gates and is never used as a CI baseline (the comparator refuses it anyway: different machine key).
CI baselines never decide absolute gates.

Optional improvement, for the owner to decide (O5): the job currently turns exit 3 into a plain
green job with a `::notice::`. Writing "gate not evaluated" into the job summary, or failing after a
grace period, would make an ungated night harder to mistake for a pass. Not changed here.

## 5. Corrections made to `PHASE_0_REPORT.md`

Factual corrections only; no measured number, gate verdict or ADR changed.

- Status line and §4 table: P0-9 changed from Open to Pass with the nightly evidence on `e1df62a`
  (run 50415593798) and the earlier run on `3f7f4c0`; A0-1 and A0-3 rows now cite the nightly runs
  instead of "has not run yet".
- §4.1 item 1 said the default branch "is still `phase-7d-camera-optics`"; it has been
  `v3-development` since 2026-12-18. Rewritten with the current state and the first scheduled run.
- §4.1 item 2: records that no runner baseline exists yet and that runners rotate CPU models, so
  several baselines are needed; points to this audit for the procedure.

Observations left unchanged (not acceptance-relevant, noted for a later docs pass):

- PHASE_0_PLAN §9.8 opens with "No change to the kernel", but K12 changed `kernel/dmath` in PR J.
- `packages/testkit/test/save-load.test.ts` labels the command-log replay block "(SD-5, A0-3)";
  A0-3 is the RNG battery.

## 6. Phase 0 completion decision

**READY WITH DOCUMENTED OPERATIONAL FOLLOW-UPS.**

Why not "READY TO CLOSE" without qualification:

- The nightly G0 relative gate (a Phase 0 CI deliverable, T0.5/D-05) exists but does not yet gate
  anything, because no runner baseline is committed and one baseline will not cover the rotating
  runner CPUs.
- The scheduled nightly has not fired yet; its jobs are proven by a manual run on the same commit.

Why not "NOT READY":

- Every plan §8 criterion (A0-1…A0-5, P0-6…P0-11) has passing evidence on `e1df62a` from CI, the
  nightly tier and an independent local run; G0 passes on the M1 Pro reference with margin
  (27–53 % of each limit); T9.1 and T9.2 are met.
- The two open kernel items (NaN canonicalization, F11 `-0`) are owner-chosen follow-ups with
  documented mitigations, and no Phase 0 evidence depends on them.

### 6.1 Proposed release tag (not created)

- Tag: `v3.0.0-alpha.0` (ROADMAP §1 milestone M0; plan §12 step 4). Verified absent on the remote.
- Proposed target: the merge commit of this audit PR on `v3-development` (docs-only on top of
  `e1df62a`), so the tag carries the corrected report. `e1df62a` is equally valid if the owner
  prefers to tag before merging this PR.
- Cloud sessions cannot push non-`claude/*` refs, and this audit has no authorization to tag. If the
  owner approves, from the server clone:
  ```sh
  git fetch origin v3-development
  git tag -a v3.0.0-alpha.0 <commit> -m "Cityscape 3.0 Phase 0 (Foundations) complete; see docs/implementation/PHASE_0_POST_MERGE_AUDIT.md"
  git push origin v3.0.0-alpha.0
  ```

## 7. Owner decisions

| ID | Decision | Recommendation |
| --- | --- | --- |
| O1 | Close Phase 0 and create `v3.0.0-alpha.0` now, with §4 as follow-ups, or wait for the first scheduled nightly and the first baseline | Tag after this PR merges; the follow-ups are operational and do not change the code being tagged |
| O2 | When to run the kernel PR that canonicalizes NaN in f64 hashing and snapshot encoding (already chosen in principle on 2026-12-18) | Before any Phase 1 domain code stores f64 state, i.e. first item after the tag |
| O3 | F11: reject or normalise `-0` in kernel `checkCommand` | Reject (matches the protocol boundary); could ride in the same small kernel PR as O2 if the owner agrees |
| O4 | ADR-001…029 stay Proposed or move to Accepted | Owner's call; Phase 0 implemented them without contradiction (D1–D8 recorded) |
| O5 | Make an ungated nightly bench night visibly distinct from a pass | Optional; job summary line |
| O6 | Commit the first CI-runner baseline (Xeon Platinum 8573C, run 50415593798) and later ones per CPU model | Yes, via a PR, following §4.2 |

## 8. Recommended next step toward Phase 1

1. Merge this audit PR; owner decides O1 and creates the tag.
2. Commit the first runner baseline (O6) and check the first scheduled nightly.
3. Run the small kernel hardening PR (O2, optionally O3) on the owner's go.
4. Then write the Phase 1 implementation plan (world model and generation v1, ROADMAP Phase 1) as a
   plan-only PR, as was done for Phase 0 (PR #2), resolving the open product questions it needs
   (notably U7 max city size) before any Phase 1 code.
