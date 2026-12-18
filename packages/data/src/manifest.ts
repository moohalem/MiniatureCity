/**
 * Data-pack manifest (ADR-025). Every pack is one JSON document:
 *
 * ```json
 * { "manifest": { "format": 1, "id": "core.base", "version": "1.0.0", "title": "Base content" },
 *   "sections": { "<section>": <value validated by the caller's schema>, ... } }
 * ```
 *
 * The manifest is the same for every pack; the sections and their schemas belong to the packages
 * that consume them (this package defines none). Rules:
 * - `format`: the pack-document format, `PACK_FORMAT` (1). A reader rejects other formats.
 * - `id`: lower-case dotted/dashed identifier, at most 64 characters (`core.base`, `test.toy-1`).
 * - `version`: semantic version core `MAJOR.MINOR.PATCH` without leading zeros.
 * - `title`: 1–120 characters; `description`: optional, at most 2000 characters.
 * - No other keys: an unknown key is an error, never ignored.
 */
import { z } from 'zod';

/** Version of the pack-document format this reader understands. */
export const PACK_FORMAT = 1;

export const PACK_ID_PATTERN = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
export const MAX_PACK_ID_LENGTH = 64;
export const PACK_VERSION_PATTERN = /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;
/** Section names: the same identifier rule as kernel and contracts names. */
export const SECTION_NAME_PATTERN = /^[a-z][A-Za-z0-9_]*$/;

export const packIdSchema = z
  .string()
  .max(MAX_PACK_ID_LENGTH, `pack id must be at most ${MAX_PACK_ID_LENGTH} characters`)
  .regex(PACK_ID_PATTERN, 'pack id must be lower-case words joined by "." or "-", starting with a letter');

export const packVersionSchema = z.string().regex(PACK_VERSION_PATTERN, 'version must be MAJOR.MINOR.PATCH (no leading zeros)');

export const packManifestSchema = z.strictObject({
  format: z.literal(PACK_FORMAT, `format must be ${PACK_FORMAT}`),
  id: packIdSchema,
  version: packVersionSchema,
  title: z.string().min(1, 'title must not be empty').max(120),
  description: z.string().max(2000).optional(),
});

export type PackManifest = z.output<typeof packManifestSchema>;
