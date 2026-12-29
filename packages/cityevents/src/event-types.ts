/** The `events` section of the `core` pack (ADR-025, EVENT_SYSTEM.md §2): what can happen in the city, as plain values. */
import { z } from 'zod';

const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'must be a time from "00:00" to "23:59"');

const buildings = z.array(z.string());
/** What all types have. */
const common = {
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  /** It never changes, so that a new type changes nothing for the others. */
  number: z.int().min(1).max(255),
  /** On so many of 100 days. */
  chance: z.int().min(0).max(100),
};
/** What the types have that are about a vehicle. */
const withVehicle = {
  ...common,
  /** It begins between these times. They compare as text. */
  between: z.tuple([time, time]).refine(([first, last]) => first < last, 'the last time is not after the first'),
  /** Minutes from the moment when the vehicle is there that the event is about, until the end. */
  stays: z.int().min(1),
  /** After so many minutes, it is over in any case. */
  limit: z.int().min(1),
};
const eventType = z.discriminatedUnion('effect', [
  /** The trip of the next bus that comes to the stop ends there. */
  z.strictObject({ ...withVehicle, effect: z.literal('busOutOfService'), at: z.literal('bus-stop') }),
  /** A building is closed, and a vehicle of the rescue station comes. `at` are the types of buildings that have one on such a day. */
  z.strictObject({ ...withVehicle, effect: z.literal('closed'), at: z.strictObject({ weekday: buildings, weekend: buildings }) }),
  /** People can choose to go there when they plan their day. It lasts `minutes`, there is room for so many visitors, and they leave over `leaves` minutes after it. */
  z.strictObject({ ...common, effect: z.literal('invitation'), at: z.strictObject({ weekday: buildings, weekend: buildings }), starts: time, minutes: z.int().min(1), room: z.int().min(1), leaves: z.int().min(0) }),
]);
export type EventType = z.output<typeof eventType>;
export type Effect = EventType['effect'];

export const eventTypesSchema = z
  .array(eventType)
  .refine((types) => types.every(({ id, number }, i) => types.findIndex((t) => t.id === id || t.number === number) === i), 'repeats an id or a number')
  .refine((types) => types.every((type) => type.effect === 'invitation' || type.stays <= type.limit), 'stays longer than its limit');
