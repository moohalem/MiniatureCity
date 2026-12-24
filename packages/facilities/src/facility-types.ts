/**
 * The `facilityTypes` section of the `core` data pack (ADR-025: the package that owns a concept owns
 * its schema). A facility's type number in the world is its position in this list.
 *
 * The schema does not convert anything: the host checks a loaded pack against it a second time, so
 * its output must be valid input.
 */
import { CAPACITY_ROLES } from '@cityscape/world';
import { z } from 'zod';
import { hoursSchema } from './hours.js';

const name = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter');
const people = z.int().min(0).max(0xffff_ffff);

const facilityType = z
  .strictObject({
    id: name,
    hours: hoursSchema,
    /** What people do here, and in which role. The role decides which capacity counts. */
    activities: z.record(name, z.enum(CAPACITY_ROLES)),
    /** People one facility of this type holds, per role. */
    capacity: z
      .strictObject({ staff: people, visitor: people, resident: people, student: people })
      .refine((c) => c.staff + c.visitor + c.resident + c.student > 0, 'needs room for at least 1 person'),
  })
  .superRefine(({ activities, capacity }, ctx) => {
    for (const [activity, role] of Object.entries(activities)) {
      if (capacity[role] === 0) ctx.addIssue({ code: 'custom', path: ['activities', activity], message: `there is no room for the role '${role}'` });
    }
  });
export type FacilityType = z.output<typeof facilityType>;

export const facilityTypesSchema = z.array(facilityType).superRefine((types, ctx) => {
  types.forEach((t, i) => {
    if (types.findIndex((u) => u.id === t.id) !== i) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: `repeats the type '${t.id}'` });
  });
});
