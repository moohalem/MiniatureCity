/** The `cities` data pack: what characters and sizes a generated city can have (PHASE_2_PLAN.md §3). */
import { z } from 'zod';

const unique = (rows: readonly { readonly id: string }[]): boolean => rows.every(({ id }, i) => rows.findIndex((r) => r.id === id) === i);
const metres = z.number().positive();

const character = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter'),
  pattern: z.enum(['grid', 'organic', 'curved']),
  /** From west to east, and from south to north. */
  block: z.tuple([metres, metres]),
  /** The share of four-way junctions, in percent. */
  fourWay: z.number().min(0).max(100),
});
export const charactersSchema = z.array(character).refine(unique, 'repeats an id');
export type Character = z.output<typeof character>;

/** The id is also the `sizePreset` of the config, which allows no "-". */
const size = z.strictObject({ id: z.string().regex(/^[a-z][A-Za-z0-9_]*$/, 'must be letters, digits and "_", starting with a lower-case letter'), width: metres });
export const sizesSchema = z.array(size).refine(unique, 'repeats an id');
export type CitySize = z.output<typeof size>;
