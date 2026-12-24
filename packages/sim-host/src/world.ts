/**
 * The world of a run (ADR-031). The host builds it from the `core` data pack before any domain
 * registers, for fresh runs and restores alike; nothing else can supply one.
 */
import { activitiesSchema, choiceSchema, dayTemplatesSchema, householdsSchema, needsSchema, portionsSchema } from '@cityscape/citizens';
import { CORE_PACK_ID } from '@cityscape/contracts';
import { definePackSchema, type LoadedPack, type PackSchema, type SectionSchemas } from '@cityscape/data';
import { economySchema } from '@cityscape/economy';
import { facilityTypesSchema } from '@cityscape/facilities';
import { KernelError } from '@cityscape/kernel';
import { busSchema } from '@cityscape/mobility';
import type { WorldView } from '@cityscape/world';
import { buildDistrict, districtSchema } from '@cityscape/worldgen';

/**
 * Load the `core` pack with this schema. Each section's schema belongs to the package that uses it.
 * The type is written out because the inferred one names zod, which this package does not depend on.
 */
export const corePackSchema: PackSchema<{
  readonly facilityTypes: typeof facilityTypesSchema;
  readonly economy: typeof economySchema;
  readonly households: typeof householdsSchema;
  readonly needs: typeof needsSchema;
  readonly activities: typeof activitiesSchema;
  readonly portions: typeof portionsSchema;
  readonly choice: typeof choiceSchema;
  readonly dayTemplates: typeof dayTemplatesSchema;
  readonly bus: typeof busSchema;
  readonly district: typeof districtSchema;
}> = definePackSchema({
  facilityTypes: facilityTypesSchema,
  economy: economySchema,
  households: householdsSchema,
  needs: needsSchema,
  activities: activitiesSchema,
  portions: portionsSchema,
  choice: choiceSchema,
  dayTemplates: dayTemplatesSchema,
  bus: busSchema,
  district: districtSchema,
});

/** Builds the world of the `core` pack in `packs`. A run without that pack has no world. Throws `KernelError` if it is invalid. */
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
