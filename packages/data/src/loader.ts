/**
 * Pack loader (ADR-025). `loadPack(text, schema, expect?)`:
 * 1. reads `text` with the strict JSON reader (`syntax`, `duplicate-key`, `too-deep`, `too-large`);
 * 2. validates the document with Zod: `{ manifest, sections }` and nothing else, the manifest
 *    schema, and each section with the caller's schema; unknown sections are errors (`schema`);
 * 3. hashes the parsed document (`packHash`) and checks it, the id and the version against `expect`
 *    (`mismatch`);
 * 4. returns the manifest and the deep-frozen section values (Zod output, so typed), with the hash
 *    and the `DataPackRef` that goes into snapshot headers.
 *
 * Every issue of steps 2–3 is reported, with its JSON path, sorted by path. The loader takes text,
 * not files: reading files or fetching URLs is the host's job (no Node or browser APIs here).
 */
import { err, KernelError, ok, requireRange, type DataPackRef, type Result } from '@cityscape/kernel';
import { z } from 'zod';
import { packHash } from './hash.js';
import { jsonPath, sortIssues, type DataIssue } from './issues.js';
import { parseStrictJson } from './json.js';
import { packIdSchema, packManifestSchema, packVersionSchema, SECTION_NAME_PATTERN, type PackManifest } from './manifest.js';

/** The section schemas of one kind of pack, by section name. */
export type SectionSchemas = Readonly<Record<string, z.ZodType>>;

/** Validated section values of a pack with section schemas `S`. */
export type PackSections<S extends SectionSchemas> = z.output<z.ZodObject<S, z.core.$strict>>;

export interface PackSchema<S extends SectionSchemas> {
  readonly sections: S;
  /** The whole-document schema: `{ manifest, sections }`, both strict. */
  readonly document: z.ZodType<{ manifest: PackManifest; sections: PackSections<S> }>;
}

/** What the caller expects to load (e.g. the ids and hashes recorded in a snapshot header). */
export interface PackExpectation {
  readonly id?: string;
  readonly version?: string;
  /** u32 pack hash. */
  readonly hash?: number;
}

export interface LoadedPack<S extends SectionSchemas> {
  readonly manifest: Readonly<PackManifest>;
  readonly sections: PackSections<S>;
  /** `packHash` of the document, a u32. */
  readonly hash: number;
  /** `{ id, hash }` for snapshot and log headers. */
  readonly ref: DataPackRef;
}

/**
 * Builds the schema of a kind of pack from its section schemas. Throws `KernelError('range')` for
 * a section name that does not match `SECTION_NAME_PATTERN` or a value that is not a Zod schema.
 */
export function definePackSchema<const S extends SectionSchemas>(sections: S): PackSchema<S> {
  requireRange(typeof sections === 'object' && sections !== null && !Array.isArray(sections), 'section schemas must be an object');
  for (const name of Object.keys(sections)) {
    requireRange(SECTION_NAME_PATTERN.test(name), `invalid section name: '${name}'`);
    requireRange(sections[name] instanceof z.ZodType, `section '${name}': not a Zod schema`);
  }
  const frozen = Object.freeze({ ...sections });
  const document = z.strictObject({ manifest: packManifestSchema, sections: z.strictObject(frozen) });
  return Object.freeze({ sections: frozen, document: document as unknown as PackSchema<S>['document'] });
}

function checkExpectation(e: PackExpectation): void {
  requireRange(typeof e === 'object' && e !== null, 'expectation must be an object');
  if (e.id !== undefined) requireRange(packIdSchema.safeParse(e.id).success, `expected id is not a valid pack id: '${String(e.id)}'`);
  if (e.version !== undefined) requireRange(packVersionSchema.safeParse(e.version).success, `expected version is not a valid version: '${String(e.version)}'`);
  if (e.hash !== undefined) requireRange(Number.isInteger(e.hash) && e.hash >= 0 && e.hash <= 0xffff_ffff, `expected hash must be a u32, got ${String(e.hash)}`);
}

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

const hex = (n: number): string => `0x${n.toString(16).padStart(8, '0')}`;

/** Reads, validates and hashes a pack. See the module comment. */
export function loadPack<S extends SectionSchemas>(text: string, schema: PackSchema<S>, expect: PackExpectation = {}): Result<LoadedPack<S>, readonly DataIssue[]> {
  if (!(typeof schema === 'object' && schema !== null && schema.document instanceof z.ZodType)) throw new KernelError('range', 'not a pack schema (use definePackSchema)');
  checkExpectation(expect);
  const parsed = parseStrictJson(text);
  if (!parsed.ok) return parsed;
  const issues: DataIssue[] = [];
  const result = schema.document.safeParse(parsed.value);
  if (!result.success) {
    for (const i of result.error.issues) {
      issues.push({ path: jsonPath(i.path.map((p) => (typeof p === 'number' ? p : String(p)))), code: 'schema', message: i.message });
    }
    return err(sortIssues(issues));
  }
  const hash = packHash(parsed.value);
  const { manifest, sections } = result.data;
  if (expect.id !== undefined && expect.id !== manifest.id) issues.push({ path: '$.manifest.id', code: 'mismatch', message: `expected pack '${expect.id}', found '${manifest.id}'` });
  if (expect.version !== undefined && expect.version !== manifest.version) {
    issues.push({ path: '$.manifest.version', code: 'mismatch', message: `expected version ${expect.version}, found ${manifest.version}` });
  }
  if (expect.hash !== undefined && expect.hash !== hash) issues.push({ path: '$', code: 'mismatch', message: `expected pack hash ${hex(expect.hash)}, found ${hex(hash)}` });
  if (issues.length > 0) return err(sortIssues(issues));
  return ok(
    Object.freeze({
      manifest: deepFreeze(manifest),
      sections: deepFreeze(sections),
      hash,
      ref: Object.freeze({ id: manifest.id, hash }),
    }),
  );
}
