# @cityscape/kernel

L0 infrastructure for the simulation (ARCHITECTURE.md §6.2, SIMULATION_DESIGN.md). Imports nothing
from the project (ARCHITECTURE.md §5 rule 4). Every module here is deterministic: no wall-clock
time, no host timers, no `Math.random`, no transcendental `Math.*` (lint-enforced).

| Module | Spec | Phase 0 PR |
| --- | --- | --- |
| `time` | SIMULATION §2.1, ADR-005, ADR-007 | B |
| `ids` | ARCHITECTURE §8 | B |
| `result`, `errors`, `log` | ARCHITECTURE §11, SIMULATION §9 | B |
| `collections` | SIMULATION §7.2 | B |
| `dmath` | SIMULATION §7.3, ADR-009 | B |
| `rng` | SIMULATION §7.1, ADR-008 | B |
| `store`, `hash`, ownership | ARCHITECTURE §8, SIMULATION §5, §7.4 | C |
| `scheduler`, `messages`, `commands` | SIMULATION §3.2, §6; ARCHITECTURE §7.1 | D |
| `snapshot` | SIMULATION §8 | E |
