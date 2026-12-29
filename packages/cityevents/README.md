# @cityscape/cityevents

L2 domain for the events of the city (`docs/architecture/EVENT_SYSTEM.md`, ADR-043): what happens, where, and from when to when. It knows
no other domain. The others read which effects are active and decide themselves what that means for them.

| File | Contents |
| --- | --- |
| `ports.ts` | The ports: all that other domains may import, from `@cityscape/cityevents/ports` |
| `event-types.ts` | The schema of the `events` section of `packs/core` (the host uses it to load the pack) |
| `cityevents.ts` | The domain: one table of events, the dice at 03:00, the command `startEvent` |

Things to know:

- **Effects are read, never applied and undone.** So nothing can be left over when an event ends.
- **The dice** are thrown once a day for each type, with random numbers from the seed, the day and the `number` of the type. A new type
  changes nothing for the others. A number never changes.
- **The switch** is the feature `randomEvents` of a run. Without it, only commands start events.
- **A command** `{ k: 'startEvent', type, line, stop }` starts an event now. A wrong one is ignored.
- **Bus breakdown** (`busOutOfService`): the next bus that comes to the stop after the beginning ends its trip there and stands for `stays` minutes.
  If none comes in time, the event is over after `limit` minutes. It can happen between the first and the last stop of a line, where the street
  has 60 m or more to the next crossing, so that the next bus has room behind the broken one.
- **Fire alarm** (`closed`): the building is closed from the beginning to the end, and `buildingCloses` calls the fire engine, which `mobility` sends from the
  rescue station. The event ends `stays` minutes after it came, or after `limit` minutes if it cannot come in time. Two alarms in one building keep it closed until
  both are over. The command is `{ k: 'startEvent', type, facility }`.
- **Park concert** (`invitation`): it is known at 03:00, before people plan their day (`invitations`). The park has room for `room` visitors from an hour before the beginning
  (`roomIn`, and `moreRoom` calls in whoever waits), and this room stays until the last guest has left. The guests leave over `leaves` minutes. A command is for the next evening
  that people have not planned yet, and one park has one concert in an evening.
- **An event is forgotten** a day after its end, so the table stays small and is also the list of today.

The tests with the real host are in `packages/sim-host/test/cityevents.test.ts`, because a domain may not import `sim-host`.
