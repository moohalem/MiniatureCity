/**
 * @cityscape/data (ARCHITECTURE.md §5 L0, ADR-025): data-pack manifest schema, strict JSON reader,
 * loader and canonical pack hash. Imports only `kernel` and `zod`; defines no content sections
 * (each consuming package owns its section schemas).
 */
export { packHash, canonicalPackText, PACK_HASH_SEED } from './hash.js';
export { jsonPath, type DataIssue, type DataIssueCode } from './issues.js';
export { MAX_PACK_DEPTH, MAX_PACK_TEXT_LENGTH, parseStrictJson } from './json.js';
export { definePackSchema, loadPack, type LoadedPack, type PackExpectation, type PackSchema, type PackSections, type SectionSchemas } from './loader.js';
export {
  MAX_PACK_ID_LENGTH,
  PACK_FORMAT,
  PACK_ID_PATTERN,
  PACK_VERSION_PATTERN,
  packIdSchema,
  packManifestSchema,
  packVersionSchema,
  SECTION_NAME_PATTERN,
  type PackManifest,
} from './manifest.js';
