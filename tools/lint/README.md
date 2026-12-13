# tools/lint

ESLint and dependency-cruiser for the whole workspace. The configs live at the repository root
(`eslint.config.js`, `.dependency-cruiser.cjs`); the root `eslint.config.js` delegates to
`tools/lint/eslint.config.js` so that plugins resolve from this package.

## Why this package pins TypeScript 6.0

The project compiles with **TypeScript 7** (ADR-002, root `devDependencies`). TypeScript 7 is the
native compiler and ships **no JavaScript compiler API** (`require('typescript')` exposes only
`version`). Tools that parse TypeScript through that API cannot use it:

| Tool | Requirement | Finding (2026-12-13) |
| --- | --- | --- |
| `typescript-eslint` 8.75.0 | peer `typescript >=4.8.4 <6.1.0`, uses the JS API | Fails to install against TS 7 (ERESOLVE) and would have no API to call. |
| `dependency-cruiser` 18.9.1 | uses the JS API when present to parse `.ts` | Needs a TS with the JS API. |

**Workaround:** this package depends on `typescript@6.0.3` **only as a parser** for these two tools.
pnpm's isolated `node_modules` gives them TS 6 while every build and type check uses TS 7. No
compiler option is weakened and nothing is compiled with TS 6. The lint rules used here are
syntactic (no type-aware rules), so the parser version cannot change a type-checking result.

Remove this pin when `typescript-eslint` and `dependency-cruiser` support TS 7.
