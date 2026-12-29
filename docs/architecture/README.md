# Cityscape 3.0 architecture specification

Read in this order:

| # | Document | What it covers |
| --- | --- | --- |
| 1 | [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) | Vision, scope, features, quality bar, long-term direction, glossary |
| 2 | [ARCHITECTURE.md](ARCHITECTURE.md) | **Authoritative** structure: principles, V2 assessment, runtime topology, packages, ownership, interaction model, technology choices, risks, assumptions, open decisions |
| 3 | [SIMULATION_DESIGN.md](SIMULATION_DESIGN.md) | Honest time, next-event advance loop with gated micro steps, determinism, commands, save/load, logging, headless, debugging |
| 4 | [CITIZEN_SYSTEM.md](CITIZEN_SYSTEM.md) | Citizen and household data, needs, agendas, decision architecture, reactions, social ties, household economy, fidelity |
| 5 | [MOBILITY_SYSTEM.md](MOBILITY_SYSTEM.md) | Networks, routing, journeys and legs, road traffic (micro/meso), transit, rail, passengers, disruptions |
| 6 | [WORLD_GENERATION.md](WORLD_GENERATION.md) | World model, generation pipeline W1–W13, validation, extensibility |
| 7 | [EVENT_SYSTEM.md](EVENT_SYSTEM.md) | City events: the small framework of 3.0, and what can come later |
| 8 | [RENDERING_ARCHITECTURE.md](RENDERING_ARCHITECTURE.md) | Frames, interpolation, static scene, synthesis, animation, lighting, assets, budgets |
| 9 | [PERFORMANCE_STRATEGY.md](PERFORMANCE_STRATEGY.md) | Fidelity tiers, governor, data structures, CPU/memory budgets, benchmarks, M1 Pro feasibility and targets |
| 10 | [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) | Phases 0–9, dependencies, milestones, acceptance criteria, testing strategy |
| 11 | [ARCHITECTURAL_DECISIONS.md](ARCHITECTURAL_DECISIONS.md) | ADR-001 to ADR-029 and ADR-032 with alternatives and reasons |
| 12 | [ARCHITECTURE_VALIDATION.md](ARCHITECTURE_VALIDATION.md) | The seven validation scenarios walked through the architecture |

Related: [../v2-audit/ASSET_AUDIT.md](../v2-audit/ASSET_AUDIT.md) (what Version 2 assets and
algorithms can be reused, and how), and
[../implementation/REVIEW_PROCESS.md](../implementation/REVIEW_PROCESS.md) (who reviews what in Phases 7, 7.5 and 8).

Status: **Proposed**. Implementation starts with Phase 0 once these documents are approved.
