# @cityscape/testkit

Test-only fixtures for the simulation host (PHASE_0_PLAN §6.1, T6.2; D5). Imported only by tests,
`apps/headless` and `tools` (dependency-cruiser enforces this); never by runtime packages. It is a
deterministic package: the same lint bans as the kernel apply.

| File | Contents |
| --- | --- |
| `toy-domain.ts` | The toy domain: `N` agents (default 10,000) in a SoA table (`counter u32`, `energy f64`, `pings u32`, `rngCtr u32`, `pending u32`, `self handle`); keyed RNG per agent; exponential `act` delays (5% delay 0 → same-time cascades); 20% `ping` messages whose subscriber sometimes schedules a lower-order `nudge` at the same time; 3% cancel-and-reschedule of another agent's pending `act`; 0.5% far events 1–3 h ahead (far queue); a recurring 15-minute `quarter`; `poke{agent}` command; extra chunk `stats`; invariants |
| `toy-micro.ts` | Toy micro participant: 500 particles active only in configured windows (default 06:00:00.050–06:15 and 18:00–18:10). A window opens by event and materialises at the next grid instant; positions integrate with `dmath.sin/cos` |
| `request-fixture.ts` | `venue`, `courier`, `visitor`: three domains that use read and request ports (nested two deep), with options that plant one breach each (`violate`, `reenter`) (ADR-032) |
| `synthetic-stores.ts` | A domain with a 50k-row table (every column type, every 7th row freed) and an arena, for performance and snapshot tests |
| `scenarios.ts` | `toyConfig`, `toyModules`, `createToyRun` (records minute hashes), `hashTrail`, `minutes` |

Toy invariants: `sum(pings)` equals messages delivered; every agent has exactly one pending `act`
(its stored id is pending); scheduled − fired − cancelled = N; far events pending ≥ 0; table and
micro-window invariants.

The integration tests for the host (determinism, SD-3/4/5/9/10, toy day) live in `test/` here,
because `sim-host` tests may not import `testkit`.
