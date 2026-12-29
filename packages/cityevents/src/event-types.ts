/** The `events` section of the `core` pack (ADR-025, EVENT_SYSTEM.md §2): what can happen in the city, as plain values. */
import { z } from 'zod';

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time from "00:00" to "23:59"');

const eventType = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  /** It never changes, so that a new type changes nothing for the others. */
  number: z.int().min(1).max(255),
  /** On so many of 100 days. */
  chance: z.int().min(0).max(100),
  /** It begins between these times. They compare as text. */
  between: z.tuple([time, time]).refine(([first, last]) => first < last, 'the last time is not after the first'),
  /** At which places it can happen. */
  at: z.literal('bus-stop'),
  /** `busOutOfService`: the trip of the next bus that comes there ends. */
  effect: z.literal('busOutOfService'),
  /** Minutes from the moment when the vehicle is there that the event is about, until the end. */
  stays: z.int().min(1),
  /** After so many minutes, it is over in any case. */
  limit: z.int().min(1),
});
export type EventType = z.output<typeof eventType>;
export type Effect = EventType['effect'];

export const eventTypesSchema = z
  .array(eventType)
  .refine((types) => types.every(({ id, number }, i) => types.findIndex((t) => t.id === id || t.number === number) === i), 'repeats an id or a number')
  .refine((types) => types.every(({ stays, limit }) => stays <= limit), 'stays longer than its limit');
