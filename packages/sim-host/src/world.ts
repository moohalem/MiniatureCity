/**
 * The world of a run (ADR-031). The host builds it from the `core` data pack before any domain
 * registers, for fresh runs and restores alike; nothing else can supply one.
 */
import { definePackSchema, type LoadedPack, type PackSchema, type SectionSchemas } from '@cityscape/data';
import { facilityTypesSchema } from '@cityscape/facilities';
import { KernelError } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { buildDistrict, districtSchema } from '@cityscape/worldgen';

/** The pack that holds the world. A run without it has no world. */
export const CORE_PACK_ID = 'core';
/**
 * Load the `core` pack with this schema. Each section's schema belongs to the package that uses it.
 * The type is written out because the inferred one names zod, which this package does not depend on.
 */
export const corePackSchema: PackSchema<{ readonly facilityTypes: typeof facilityTypesSchema; readonly district: typeof districtSchema }> = definePackSchema({ facilityTypes: facilityTypesSchema, district: districtSchema });

/** Builds the world of the `core` pack in `packs`, if there is one. Throws `KernelError` if it is invalid. */
export function buildWorld(packs: readonly LoadedPack<SectionSchemas>[]): WorldView | undefined {
  const pack = packs.find((p) => p.manifest.id === CORE_PACK_ID);
  if (pack === undefined) return undefined;
  // `packs` does not say which schema a pack was loaded with, so check it against the right one.
  const core = corePackSchema.document.safeParse({ manifest: pack.manifest, sections: pack.sections });
  if (!core.success) throw new KernelError('range', `the '${CORE_PACK_ID}' pack was not loaded with corePackSchema: ${core.error.message}`);
  const { district, facilityTypes } = core.data.sections;
  const world = buildDistrict(district, facilityTypes);
  if (!world.ok) throw new KernelError('range', `invalid district: ${world.error.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  return world.value;
}
