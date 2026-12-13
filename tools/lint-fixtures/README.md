# Lint and dependency-rule fixtures

Deliberate violations used by `tools/checks` (`pnpm verify:fixtures`, run in CI) to prove that
the guard rails actually reject what they claim to reject (PHASE_0_PLAN.md A0-4).

- `eslint/*.ts`: each file breaks exactly one determinism ban and declares the rule it expects
  in a `// expect: <rule-id>` header. `eslint/valid/` must lint clean.
- `deps/`: a miniature tree that mirrors `packages/` and `apps/`. dependency-cruiser runs inside it
  with the real `.dependency-cruiser.cjs`. Each file declares the rules it must violate, or
  `clean`. The fake packages here are fixtures, not workspace packages.

These files are excluded from the normal lint, dependency and type-check runs.
