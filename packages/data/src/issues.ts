/**
 * Load errors of the data package. Every problem found in a pack is reported as a `DataIssue`
 * with the JSON path of the offending value (`$`, `$.manifest.id`, `$.sections.items[2].weight`,
 * `$["odd key"]`), a stable code and a readable message. Lists of issues are sorted by path, then
 * code, then message, so the report does not depend on the order checks ran in.
 */
export type DataIssueCode =
  /** Not JSON (message gives line and column). */
  | 'syntax'
  /** An object has the same key twice (plain `JSON.parse` would keep the last one silently). */
  | 'duplicate-key'
  /** The key `"__proto__"`, which would not survive as data. */
  | 'reserved-key'
  /** Nested deeper than `MAX_PACK_DEPTH`. */
  | 'too-deep'
  /** Text longer than `MAX_PACK_TEXT_LENGTH`. */
  | 'too-large'
  /** The value does not match the manifest or a section schema. */
  | 'schema'
  /** The pack is valid but is not the pack the caller expected (id, version or hash). */
  | 'mismatch';

export interface DataIssue {
  readonly path: string;
  readonly code: DataIssueCode;
  readonly message: string;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** JSON path text of `segments`: identifiers as `.key`, other keys as `["key"]`, indices as `[i]`. */
export function jsonPath(segments: readonly (string | number)[]): string {
  let out = '$';
  for (const s of segments) out += typeof s === 'number' ? `[${s}]` : IDENT.test(s) ? `.${s}` : `[${JSON.stringify(s)}]`;
  return out;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Sorted, frozen copy of `issues`. */
export function sortIssues(issues: readonly DataIssue[]): readonly DataIssue[] {
  const out = issues.map((i) => Object.freeze({ path: i.path, code: i.code, message: i.message }));
  out.sort((a, b) => cmp(a.path, b.path) || cmp(a.code, b.code) || cmp(a.message, b.message));
  return Object.freeze(out);
}
