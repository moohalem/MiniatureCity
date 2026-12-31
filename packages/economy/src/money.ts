/**
 * The `economy` section of the `core` data pack (ADR-025). All amounts are whole cents, and all bills are for a week.
 *
 * `z.int()` accepts safe integers only, so no amount is large enough to be rounded.
 */
import { z } from 'zod';

const name = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter');
const amount = z.int().min(1);
const orNothing = z.int().min(0);

export const economySchema = z
  .strictObject({
    /** What a household keeps back for each person when it decides how much it can spend freely. The bills of a week come on top. */
    reserve: orNothing,
    /** Per visit, by activity. 0 for what is free. */
    prices: z.record(name, orNothing),
    /** By facility type. Net of tax. */
    wages: z.record(name, amount),
    /** What the city pays for each retired person, for each child at school, and for each line. */
    pension: orNothing,
    childBenefit: orNothing,
    line: orNothing,
    /** One ticket for a whole journey by bus and train. */
    fare: orNothing,
    /** What a household pays for its car. */
    car: orNothing,
    /** The running costs of a business in percent of its sales, by facility type. All places of one of these types are one company. */
    costs: z.record(name, z.int().min(0).max(100)),
    /** The facility types whose wages the city pays. For all others without `costs`, the world outside pays. */
    cityPays: z.array(name),
    /** What a shop keeps after payday, and what its company keeps at most. */
    till: orNothing,
    companyReserve: orNothing,
    /** A household spends what is more than this many weeks of income outside the city. */
    weeksToKeep: z.int().min(1),
  })
  .superRefine(({ wages, costs, cityPays }, ctx) => {
    for (const type of Object.keys(costs)) {
      if (!Object.hasOwn(wages, type)) ctx.addIssue({ code: 'custom', path: ['costs', type], message: 'has no wage' });
      if (cityPays.includes(type)) ctx.addIssue({ code: 'custom', path: ['costs', type], message: 'is paid by the city, so it is no business' });
    }
    cityPays.forEach((type, i) => {
      if (!Object.hasOwn(wages, type)) ctx.addIssue({ code: 'custom', path: ['cityPays', i], message: 'has no wage' });
    });
  });
export type EconomyData = z.output<typeof economySchema>;
