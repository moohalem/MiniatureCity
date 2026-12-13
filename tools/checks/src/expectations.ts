/**
 * Fixture expectations: every fixture file starts with a header line
 *   // expect: clean
 *   // expect: <rule-id> [<rule-id> ...]
 * naming exactly the rules that must report it.
 */
export type Expectation =
  | { readonly kind: 'clean' }
  | { readonly kind: 'violations'; readonly rules: readonly string[] };

const HEADER = /^\s*\/\/\s*expect:\s*(.+?)\s*$/;
const RULE_ID = /^[a-z0-9@/_-]+$/i;

export function parseExpectation(source: string): Expectation | { readonly kind: 'missing' } {
  const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
  const match = HEADER.exec(firstLine);
  if (match === null || match[1] === undefined) return { kind: 'missing' };
  const words = match[1].split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 1 && words[0] === 'clean') return { kind: 'clean' };
  if (words.length === 0 || words.some((w) => w === 'clean' || !RULE_ID.test(w))) {
    return { kind: 'missing' };
  }
  return { kind: 'violations', rules: [...new Set(words)].sort() };
}

export function formatExpectation(e: Expectation): string {
  return e.kind === 'clean' ? '// expect: clean' : `// expect: ${e.rules.join(' ')}`;
}

export interface Verdict {
  readonly ok: boolean;
  readonly missing: readonly string[]; // expected but not reported
  readonly unexpected: readonly string[]; // reported but not expected
}

/** Exact comparison: a fixture must be reported by precisely the expected rules. */
export function judge(expected: Expectation, reportedRules: Iterable<string>): Verdict {
  const want = new Set(expected.kind === 'clean' ? [] : expected.rules);
  const got = new Set(reportedRules);
  const missing = [...want].filter((r) => !got.has(r)).sort();
  const unexpected = [...got].filter((r) => !want.has(r)).sort();
  return { ok: missing.length === 0 && unexpected.length === 0, missing, unexpected };
}
