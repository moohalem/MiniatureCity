/**
 * Pack hash (ADR-025, plan D8, F4): xxHash32 (seed 0) of the UTF-8 bytes of the canonical JSON of
 * the whole pack document (manifest and sections), as an unsigned 32-bit integer. `loadPack`
 * hashes the validated output (what the simulation uses), not the raw text. Canonical JSON
 * is the kernel's: object keys sorted by UTF-16 code unit, no whitespace, numbers as
 * `JSON.stringify` writes them. So the hash depends on the values only, not on key order,
 * whitespace or number spelling (`1`, `1.0` and `1e0` hash alike), and it covers id and version.
 *
 * It is the `hash` of the kernel snapshot header's `dataPacks[]` entries (`DataPackRef`). It is an
 * identity check against accidental drift, not a tamper-proof digest: 32 bits can collide.
 */
import { canonicalJson, xxhash32, utf8Encode, type JsonValue } from '@cityscape/kernel';

export const PACK_HASH_SEED = 0;

/** Canonical JSON text of a pack document (a value from `parseStrictJson`: finite numbers, no `-0`). */
export function canonicalPackText(document: JsonValue): string {
  return canonicalJson(document);
}

/** Pack hash of a parsed pack document, a u32. */
export function packHash(document: JsonValue): number {
  return xxhash32(utf8Encode(canonicalPackText(document)), PACK_HASH_SEED) >>> 0;
}
