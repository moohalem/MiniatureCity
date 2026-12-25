/**
 * The `economy` section of the `core` data pack (ADR-025). All amounts are whole cents.
 *
 * `z.int()` accepts safe integers only, so no amount is large enough to be rounded.
 */
import { z } from 'zod';

const name = z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be lower-case letters, digits and "-", starting with a letter');
const amount = z.int().min(1);

export const economySchema = z.strictObject({
  /** What a household keeps back when it decides how much it can spend freely. */
  reserve: z.int().min(0),
  /** Per visit, by activity. 0 for what is free. */
  prices: z.record(name, z.int().min(0)),
  /** Per week, by facility type. Net: Phase 1 has no tax, rent or bills. */
  wages: z.record(name, amount),
});
export type EconomyData = z.output<typeof economySchema>;
