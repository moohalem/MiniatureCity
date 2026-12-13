# packages/

Version 3 source packages. The modular-monolith package list, their public
interfaces and the allowed dependency directions are defined in
`docs/architecture/ARCHITECTURE.md` and enforced by `.dependency-cruiser.cjs`.
Packages are created by the Phase 0 PRs that implement them
(`docs/implementation/PHASE_0_PLAN.md` §5); none is created empty.

Rule: no package here may import from `assets/v2-reference/` or from Version 2
code. A Version 2 algorithm is ported only after it is listed as approved in
`docs/v2-audit/ASSET_AUDIT.md`.
