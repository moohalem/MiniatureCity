# @cityscape/determinism-diff

Diagnoses two diverging runs (SIMULATION_DESIGN.md §7.4; PHASE_0_PLAN.md T7.2). Input: two run
records (`cityscape run --record`, format in `packages/sim-host/src/run-record.ts`). Nothing in it
is specific to the toy domain: it works on any domains, stores and columns a record names.

```sh
determinism-diff a.ndjson b.ndjson                 # from the records alone
determinism-diff a.ndjson b.ndjson --bisect        # plus re-runs to find the instant
determinism-diff a.ndjson b.ndjson --json
```

Exit codes: 0 identical; 1 divergent; 2 usage or unreadable input; 3 not comparable (different
`SimConfig`) or no data to compare.

## Algorithm

1. **Compatibility.** Different `configId` → not comparable (hashes of different configs mean nothing).
2. **Earliest divergent checkpoint.** Over the checkpoint times both records have (minute hashes,
   state after the whole instant), the first with different global hashes, and the last equal one
   before it. Notes when records are cut short, have gaps, differ from the first checkpoint, or
   become equal again later (a non-persistent difference).
3. **Localisation** at that checkpoint, or at the first later divergent checkpoint with more
   detail (said explicitly, because by then the difference may have spread):
   domains → stores (`domain/store`, registry order) → segments of the first differing store
   (data columns in schema order, then structural `$meta`, `$gen`, `$live`, `$free`, arena `data`,
   `$meta`, `$len`). Host contributors (scheduler, bus, commands, clock, domain extra chunks) are
   compared when recorded.
4. **Bisection by game time** (`--bisect`): between the last equal and the first divergent
   checkpoint, each round probes both sides at up to 15 evenly spread times (one child process per
   side per round, `node <cli> probe <reproduce> --at …`), keeps the first sub-interval whose end
   differs and repeats until the interval is 1 ms: about four rounds per game minute. The result is
   the first instant whose state differs, localised to the column from the probe's detail.

## What it reports, and what it will not claim

| Verdict / level | Needs | Report |
| --- | --- | --- |
| identical | both records complete, ending at their requested `until`, with every game-minute checkpoint up to it, same times, all equal | number of checkpoints and the last time |
| divergent: column | per-segment hashes (`--detail columns`, or probes) | domain, store, first differing column (or structural segment), all differing columns |
| divergent: store | per-store hashes (`--detail stores`) | domain, store; asks for `--detail columns` |
| divergent: domain | per-domain hashes (always recorded) | domain; asks for `--detail stores/columns` |
| divergent: host | contributor hashes (stores/columns detail) | which host state differs (scheduler, bus, commands, clock, extra chunks) |
| insufficient | — | the global hash differs but nothing recorded explains it; or no common checkpoints; or every common checkpoint is equal but a record is cut short, lacks a minute checkpoint (even one both lack), ends before its requested `until`, or the two end at different times ("equal where compared", exit 3) |

Bisection outcomes: `found`; `not-reproduced` (both sides re-run equal here although the records
differ: the cause is the machine, Node version or build, not the inputs); `bad-probe` (a probe does
not reproduce its own record, differs where the records are equal, fails, or times out). Bisection
assumes a difference persists once it appears; it says so when probes show otherwise.

Limits: hashes are 32-bit (a collision hides a difference with probability ~2⁻³²); a column hash says
which column differs, not which row; probes re-run from game time 0, so bisecting late in a long run
costs one run to that time per side per round.
