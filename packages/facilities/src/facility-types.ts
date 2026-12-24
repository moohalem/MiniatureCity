/**
 * The `facilityTypes` section of the `core` data pack (ADR-025: the package that owns a concept owns
 * its schema). A facility's type number in the world is its position in this list.
 */
import { z } from 'zod';

const people = z.int().min(0).max(0xffff_ffff);

const facilityType = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter'),
  /** People one facility of this type holds, per role. */
  capacity: z
    .strictObject({ staff: people, visitor: people, resident: people, student: people })
    .refine((c) => c.staff + c.visitor + c.resident + c.student > 0, 'needs room for at least 1 person'),
});
export type FacilityType = z.output<typeof facilityType>;

export const facilityTypesSchema = z.array(facilityType).superRefine((types, ctx) => {
  types.forEach((t, i) => {
    if (types.findIndex((u) => u.id === t.id) !== i) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `repeats the type '${t.id}'` });
  });
});
