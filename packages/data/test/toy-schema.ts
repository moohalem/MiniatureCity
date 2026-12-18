import { z } from 'zod';
import { definePackSchema } from '../src/index.js';

/** Test-only section schemas for fixtures/toy-pack.json. */
export const TOY_SCHEMA = definePackSchema({
  settings: z.strictObject({ scale: z.number().positive(), enabled: z.boolean(), label: z.string().min(1) }),
  items: z.array(z.strictObject({ id: z.string().regex(/^[a-z]+$/), weight: z.number().min(0), tags: z.array(z.string()) })).min(1),
  extras: z.array(z.number()).optional(),
});
