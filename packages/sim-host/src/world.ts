/**
 * The world of a run (ADR-031, ADR-038): the authored district of the `core` data pack, or a generated
 * city if the config names one. The host builds it before any domain registers, for fresh runs and
 * restores alike; nothing else can supply one.
 */
import { activitiesSchema, choiceSchema, dayTemplatesSchema, householdsSchema, leisureSchema, needsSchema, portionsSchema, rushHourSchema } from '@cityscape/citizens';
import { eventTypesSchema } from '@cityscape/cityevents';
import { CORE_PACK_ID, type SimConfig } from '@cityscape/contracts';
import { definePackSchema, type LoadedPack, type PackSchema, type SectionSchemas } from '@cityscape/data';
import { economySchema } from '@cityscape/economy';
import { facilityTypesSchema } from '@cityscape/facilities';
import { KernelError, YEAR_DAYS } from '@cityscape/kernel';
import { busSchema, streetsSchema, trafficSchema, transportSchema } from '@cityscape/mobility';
import type { WorldView } from '@cityscape/world';
import { buildDistrict, buildingsSchema, charactersSchema, districtSchema, generateCity, GENERATOR_VERSION, sizesSchema } from '@cityscape/worldgen';
import { z } from 'zod';

/** The `calendar` section of the `core` pack: the holidays, as numbers of days in a year of 364 days, counted from 0. */
const calendarSchema = z.strictObject({ holidays: z.array(z.int().min(0).max(YEAR_DAYS - 1)) });

/** Load the `core` pack with this schema. Each section's schema belongs to the package that uses it. */
export const corePackSchema: PackSchema<{
  readonly calendar: typeof calendarSchema;
  readonly facilityTypes: typeof facilityTypesSchema;
  readonly events: typeof eventTypesSchema;
  readonly economy: typeof economySchema;
  readonly households: typeof householdsSchema;
  readonly needs: typeof needsSchema;
  readonly activities: typeof activitiesSchema;
  readonly leisure: typeof leisureSchema;
  readonly portions: typeof portionsSchema;
  readonly choice: typeof choiceSchema;
  readonly dayTemplates: typeof dayTemplatesSchema;
  readonly bus: typeof busSchema;
  readonly traffic: typeof trafficSchema;
  readonly district: typeof districtSchema;
}> = definePackSchema({
  calendar: calendarSchema,
  facilityTypes: facilityTypesSchema,
  events: eventTypesSchema,
  economy: economySchema,
  households: householdsSchema,
  needs: needsSchema,
  activities: activitiesSchema,
  leisure: leisureSchema,
  portions: portionsSchema,
  choice: choiceSchema,
  dayTemplates: dayTemplatesSchema,
  bus: busSchema,
  traffic: trafficSchema,
  district: districtSchema,
});

const CITIES_PACK_ID = 'cities';

/** Load the `cities` pack with this schema. Only a run of a generated city has this pack. */
export const citiesPackSchema: PackSchema<{ readonly characters: typeof charactersSchema; readonly sizes: typeof sizesSchema; readonly buildings: typeof buildingsSchema; readonly transport: typeof transportSchema; readonly streets: typeof streetsSchema; readonly rushHour: typeof rushHourSchema }> = definePackSchema({
  characters: charactersSchema,
  sizes: sizesSchema,
  buildings: buildingsSchema,
  transport: transportSchema,
  streets: streetsSchema,
  rushHour: rushHourSchema,
});

type Packs = readonly LoadedPack<SectionSchemas>[];

/** The holidays of a run. Without the `core` pack there are none. */
export const holidaysOf = (packs: Packs): readonly number[] => coreSections(packs)?.calendar.holidays ?? [];

/** Builds the world of a run. One without a `city` and without the `core` pack has none. Throws `KernelError` if it is invalid. */
export function buildWorld(config: SimConfig, packs: Packs): WorldView | undefined {
  return config.city === undefined ? district(packs) : city(config, config.city, packs);
}

function city({ seed, sizePreset }: SimConfig, { character: name, generator }: NonNullable<SimConfig['city']>, packs: Packs): WorldView {
  if (generator !== GENERATOR_VERSION) throw new KernelError('range', `the city needs version ${generator} of the generator, and this build has version ${GENERATOR_VERSION}`);
  const pack = packs.find((p) => p.manifest.id === CITIES_PACK_ID);
  if (pack === undefined) throw new KernelError('state', `a generated city needs the '${CITIES_PACK_ID}' data pack`);
  const cities = citiesPackSchema.document.safeParse({ manifest: pack.manifest, sections: pack.sections });
  if (!cities.success) throw new KernelError('range', `the '${CITIES_PACK_ID}' pack was not loaded with citiesPackSchema: ${cities.error.message}`);
  const { characters, sizes, buildings, streets } = cities.data.sections;
  const character = characters.find(({ id }) => id === name);
  if (character === undefined) throw new KernelError('range', `no character '${name}' in the '${CITIES_PACK_ID}' pack`);
  const size = sizes.find(({ id }) => id === sizePreset);
  if (size === undefined) throw new KernelError('range', `no size '${sizePreset}' in the '${CITIES_PACK_ID}' pack`);
  const core = coreSections(packs);
  if (core === undefined) throw new KernelError('state', `a generated city needs the '${CORE_PACK_ID}' data pack`);
  const world = generateCity(character, size, { buildings, types: core.facilityTypes, speed: core.traffic.speed, widths: streets }, seed);
  if (!world.ok) throw new KernelError('range', `the generated city is not valid: ${world.error.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  return world.value;
}

/** The sections of the `core` pack, if there is one. */
function coreSections(packs: Packs) {
  const pack = packs.find((p) => p.manifest.id === CORE_PACK_ID);
  if (pack === undefined) return undefined;
  // `packs` does not say which schema a pack was loaded with, so check it against the right one.
  const core = corePackSchema.document.safeParse({ manifest: pack.manifest, sections: pack.sections });
  if (!core.success) throw new KernelError('range', `the '${CORE_PACK_ID}' pack was not loaded with corePackSchema: ${core.error.message}`);
  return core.data.sections;
}

function district(packs: Packs): WorldView | undefined {
  const core = coreSections(packs);
  if (core === undefined) return undefined;
  const world = buildDistrict(core.district, core.facilityTypes);
  if (!world.ok) throw new KernelError('range', `invalid district: ${world.error.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  return world.value;
}
