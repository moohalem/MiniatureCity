# @cityscape/facilities

L2 domain for buildings (PHASE_1_ARCHITECTURE.md §5.2): when each one is open, who is inside, and who may
enter. All types behave alike; what differs is data (`facilityTypes` in `packs/core`).

```ts
const facilities = ctx.portsOf<FacilitiesPorts>('facilities');   // with requires: ['facilities']
facilities.request.requestEntry(traveller, facility, 'eat');     // 'admitted' | 'closed' | 'full' | 'notEligible'
facilities.request.leave(traveller);
facilities.request.joinQueue(traveller, facility);               // in front of a full place
```

| File | Contents |
| --- | --- |
| `ports.ts` | The ports, and the messages `facilityClosed` and `placeFree`: all that other domains may import, from `@cityscape/facilities/ports` |
| `facility-types.ts`, `hours.ts` | The schema of `facilityTypes` (the host uses it to load the pack), and opening hours |
| `facilities.ts` | The domain: state, opening and closing, entry, leaving, the `setFacilityOpen` command |

Things to know:

- **A facility** is a world index. Its type number is its position in `facilityTypes`, so that order matters.
- **A traveller** is a citizen's row index.
- **The activity decides the role,** and the role decides which capacity counts.
- **Hours:** open from the opening time up to, but not including, the closing time. A closing time at or before
  the opening time is on the next day. On a holiday, the hours are those of the weekend.
- **A place with staff** opens when its hours have begun and somebody of the staff is inside. Then it stays open until its
  hours end, also while the staff has lunch. Staff can go in from 30 minutes before the hours begin.
- **When a place closes,** the domain that owns the people inside must subscribe to `facilityClosed` and call
  `leave` for each of them, and `leaveQueue` for whoever waits there. Only small children stay in a school until a parent comes. Facilities never move anybody.
- **A queue** is for visitors, and whoever came first goes in first. When there is room, `placeFree` says so,
  and each `nextVisitor` enters in the same instant or leaves the queue. Until then, other visitors get `full`. How long people wait is up to them.
- **A concert** (`cityevents`) makes room for more visitors in a park. At its end, the park is again as large as before for whoever comes, but nobody is sent away.
- **During a fire alarm** (`cityevents`), a building is closed whatever its hours say, and `facilityAlarm` calls everybody out. Nobody goes in, and staff cannot open it.
- **`setFacilityOpen`** lasts until the place's hours next begin or end. Until then, staff cannot open a place that it closed. Places that are always open cannot be
  closed.
- **The schema converts nothing,** because the host checks a loaded pack against it a second time.

The tests with the real host are in `packages/sim-host/test/facilities*.test.ts`, because a domain may not
import `sim-host`.
