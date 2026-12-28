/** The `cities` data pack: what characters and sizes a generated city can have (PHASE_2_PLAN.md §3). */
import { z } from 'zod';

const unique = (rows: readonly { readonly id: string }[]): boolean => rows.every(({ id }, i) => rows.findIndex((r) => r.id === id) === i);
const metres = z.number().positive();
const percent = z.number().min(0).max(100);

const character = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter'),
  pattern: z.enum(['grid', 'organic', 'curved']),
  /** From west to east, and from south to north. */
  block: z.tuple([metres, metres]),
  /** The share of four-way junctions, in percent. */
  fourWay: percent,
  /** The share of the beds that are in apartments, in percent. The others are in houses. */
  apartments: percent,
  /** The share of the businesses that are on the main street, in percent. */
  mainStreet: percent,
  /** The share of the households that have a car, in percent. */
  cars: percent,
  /** The share of the lots without a building that become car parks, in percent. */
  carParks: percent,
});
export const charactersSchema = z.array(character).refine(unique, 'repeats an id');
export type Character = z.output<typeof character>;

/** From 0 to 1: from the west to the east of the city, and from the south to the north. */
const place = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]);
/** The id is also the `sizePreset` of the config, which allows no "-". */
const size = z.strictObject({
  id: z.string().regex(/^[a-z][A-Za-z0-9_]*$/, 'must be letters, digits and "_", starting with a lower-case letter'),
  width: metres,
  people: z.int().positive().multipleOf(1000),
  /** The lines of public transport besides the bus along the main street, and the places that each one passes. A train stops at these, and only there. */
  lines: z.array(z.strictObject({ kind: z.enum(['bus', 'train']), passes: z.array(place).min(2) })),
});
export const sizesSchema = z.array(size).refine(unique, 'repeats an id');
export type CitySize = z.output<typeof size>;

/** How many buildings of a type there are for 1,000 people, and how many times the capacity of the type each has. */
const row = z.strictObject({ type: z.string(), count: z.int().min(0), times: z.int().positive() });
export const buildingsSchema = z.strictObject({
  /** In homes, for 1,000 people. */
  beds: z.int().positive(),
  businesses: z.array(row),
  schools: z.array(row),
  parks: z.array(row),
  /** The type of the building for the fire engine and the police car. Each city has one. */
  station: z.string(),
});
export type Buildings = z.output<typeof buildingsSchema>;
