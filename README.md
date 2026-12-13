# Cityscape 3.0

Cityscape 3.0 is a living, autonomous city simulator: a procedurally generated city
whose citizens live, work, study, shop, travel and react to events on their own,
presented with the visual ambition of Version 2.

**Status:** Phase 0 (foundations). The architecture specification in
`docs/architecture/` is approved as the implementation baseline; the Phase 0 plan is
`docs/implementation/PHASE_0_PLAN.md`.

## Version 2

Version 2 (Miniature City 2.0) is preserved, unchanged, in two places:

| Reference | What it is |
| --- | --- |
| tag `v2.0-final` | The final Version 2 state: `phase-8-city-life` @ `ec00136` plus the two Phase 8D.3 review documents that were untracked in the local clone. |
| branch `archive/v2` | Points at the same commit as the tag. Read-only by convention: no further commits. |
| branch `phase-7d-camera-optics` | The previous default branch (Phase 7D), an ancestor of `v2.0-final`. |
| branch `phase-8-city-life` | Phase 8 work, an ancestor of `v2.0-final`. |

This branch (`v3-development`) starts from `v2.0-final`, so the full Version 2
history stays reachable with `git log`, but its tree holds no Version 2 code.
Version 3 must not inherit Version 2's architecture or dependencies for
convenience: anything taken from Version 2 is re-justified first, and recorded in
`docs/v2-audit/ASSET_AUDIT.md`.

## Layout

```
docs/
  architecture/     Version 3 architecture specification (authoritative)
  implementation/   Phase plans and reports
  v2-audit/         Audit of Version 2 assets, algorithms and lessons
assets/
  v2-reference/     Version 2 files kept as visual and technical reference only
                    (GLSL shaders, screenshots). Not imported by Version 3 code.
packages/           Version 3 modular-monolith packages (domain + infrastructure)
apps/               Version 3 entry points (browser app, headless runner)
tools/              Benchmarks, verification and build tooling
```

Reusable assets live under `assets/`, never next to code, and legacy simulation
code is not copied into this branch at all. To read Version 2 code, use the tag:
`git show v2.0-final:src/simulation/Simulation.ts`.

## Development

Requires Node 24 (`.node-version`) and pnpm (version pinned in `package.json`).

```sh
pnpm install --frozen-lockfile
pnpm build            # TypeScript 7, project references
pnpm lint             # ESLint, including layer-scoped determinism bans
pnpm deps             # dependency-cruiser: the architecture's layer graph
pnpm test             # Vitest unit + property tests (fast-check)
pnpm test:e2e         # Playwright (browser harness)
pnpm verify:fixtures  # proves lint and dependency rules reject deliberate violations
pnpm check            # build + lint + deps + test + fixtures
```

`tools/lint/README.md` explains why the lint toolchain pins a TypeScript 6 parser while
the project builds with TypeScript 7.
