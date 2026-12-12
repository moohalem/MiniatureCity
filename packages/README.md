# packages/

Version 3 source packages. The modular-monolith package list, their public
interfaces and the allowed dependency directions are defined in
`docs/architecture/ARCHITECTURE.md`. Nothing is created here until that
specification is approved.

Rule: no package here may import from `assets/v2-reference/` or from Version 2
code. A Version 2 algorithm is ported only after it is listed as approved in
`docs/v2-audit/ASSET_AUDIT.md`.
