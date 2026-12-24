# PR 4 implementation plan: facilities that open, close and admit people (M3)

**Status:** plan for Technical Director review. No code is written before it is approved and the owner
gives the go.

**Spec:** PHASE_1_PLAN M3 and PR table row 4; PHASE_1_ARCHITECTURE §5.2; the Phase 1 amendment of
ADR-017 (D7).

## 1. Goal

The first city domain. Every building of the district opens and closes by its hours, lets people in up to
its capacity, and refuses them with a reason. No citizens exist yet, so a scripted test domain plays the
visitors.

## 2. The data

Each entry of `facilityTypes` gains `hours` and `activities`:

```jsonc
{ "id": "cafe",
  "hours": { "weekday": ["07:00", "21:00"], "weekend": ["08:00", "22:00"] },
  "activities": { "eat": "visitor", "relax": "visitor", "work": "staff" },
  "capacity": { "staff": 5, "visitor": 20, "resident": 0, "student": 0 } }
```

**Hours** are `"always"`, or one window for weekdays and one for weekends. `null` means closed on those days.

- A window whose closing time is not after its opening time ends on the next day: `["18:00", "02:00"]`. It
  belongs to the day it starts on.
- A place is open from its opening time up to, but not including, its closing time.
- **Refused:** a place that never opens, equal opening and closing times (use `"always"`), and an overnight
  window that reaches or passes the opening time of the next day.

**Activities** say what people do there and in which role. The role decides which capacity counts, so the
caller cannot ask for a role the place does not give. An activity whose role has no room is refused.

The schema keeps the values as written and does not convert them. The host checks the loaded pack against
the same schema a second time, which only works if output and input have the same form. The domain converts
the times when it starts.

**First values** (pack version `0.2.0`; later PRs may tune them):

| Type | Weekday | Weekend | Activities |
| --- | --- | --- | --- |
| `apartments`, `house` | always | always | `sleep`, `eat`, `relax` (resident) |
| `school` | 07:00–17:00 | closed | `study` (student), `work` (staff) |
| `office` | 07:00–19:00 | closed | `work` (staff) |
| `grocery` | 07:00–21:00 | 07:00–21:00 | `shop` (visitor), `work` (staff) |
| `general-store` | 09:00–20:00 | 10:00–18:00 | `shop` (visitor), `work` (staff) |
| `cafe` | 07:00–21:00 | 08:00–22:00 | `eat`, `relax` (visitor), `work` (staff) |

The world does not contain hours or activities, so the golden district hash must stay `59587ac4`.

## 3. The domain: `packages/facilities`

**State.** Two tables whose rows are never freed:

| Table | One row per | Columns |
| --- | --- | --- |
| `facilityState` | facility, by world index | `open`, and one occupancy count per role |
| `occupant` | traveller, by index | the facility they are in, or none; their role there |

**Hours.** Each facility that is not always open has one pending event: its next opening or closing. The
handler sets the state from the hours and schedules the next one. Facilities run before citizens at the same
instant (order 30 against 50), so somebody who arrives at 07:00 sharp finds the door open, and at 21:00 sharp
finds it closed.

**Ports** (`src/ports.ts`, the only file other domains may import):

```ts
export type EntryResult = 'admitted' | 'closed' | 'full' | 'notEligible';

export type FacilitiesPorts = {
  read: {
    isOpen(facility: number): boolean;
    occupancy(facility: number, role: CapacityRole): number;
    /** Facilities that offer `activity` to visitors, in index order, open or not. */
    placesFor(activity: string): readonly number[];
  };
  request: {
    requestEntry(traveller: number, facility: number, activity: string): EntryResult;
    leave(traveller: number): void;
  };
};
```

- **`requestEntry`** checks in this order: the place offers the activity (`notEligible`), it is open
  (`closed`), and the role has room (`full`). One function serves every type and role.
- **Caller mistakes throw** `KernelError`: an unknown facility, entering while already inside a place, or
  leaving while inside none. They are bugs, not refusals.
- **A traveller is a citizen's row index.** Citizens are never freed in Phase 1 (ADR-033), so it is stable.
- **Whose home it is** is not checked here. Citizens own that fact and ask only for their own.

**Command.** `setFacilityOpen{facility, open}` changes the state now, and it lasts until the next scheduled
opening or closing. An unknown facility and a place that is always open are ignored: closing somebody's home
would leave them nowhere to go. Invalid commands are ignored rather than thrown, like the toy's `poke`,
because they come from a client and must not stop the run.

**Closing.** Scheduled changes and commands go through one function, so the cause makes no difference:

| Change | Message |
| --- | --- |
| Open to closed, by schedule or by command | `FacilityClosed{facility}`, exactly once, also when nobody is inside |
| Closed to closed, such as the scheduled closing after a manual one | None |
| Any opening | None |

Facilities never move anybody. The domain that owns the occupants subscribes to the message and calls `leave`
for each of them, in the same instant, so nobody is ever without a location (ARCHITECTURE §7.3). Between the
closing and that call, the place is closed and still occupied, and new entries get `closed`.

**Invariant.** For every facility and role, the count equals the matching `occupant` rows and is at most the
capacity. This also catches a count below zero.

## 4. Where the domain contract lives

**The problem.** A domain needs the types `DomainModule` and `RegisterContext`, which are in `sim-host`.
Since PR 3, `sim-host` imports `facilities`. A facilities domain that imports `sim-host` closes a cycle, which
the dependency rules and the TypeScript build both refuse. Every later domain has the same problem.

**The solution.** The types move to `contracts`, which every domain may already import:

- `domain.ts` and `micro.ts` move as they are, with the types `SimConfig` and `PackPin`. They contain types
  only. The code that validates a config stays in `sim-host`.
- `sim-host` exports the same names as before, so no other file changes.
- The pack id `core` (`CORE_PACK_ID`) moves too, because each domain reads its section from that pack.
- `contracts` may then import types from `data` and `world`, because `RegisterContext` mentions packs and the
  world. Neither imports `contracts`, so no cycle appears, and no domain gains access to anything new.

A separate package for these types would work too, but it adds a package for two files.

## 5. The host

- **`createCityModules()`** in `sim-host` returns new module objects for one run. In this PR that is
  `[facilities]`; each later domain adds itself. It takes no arguments, because modules already receive the
  config, the packs and the world in `register`.
- Nothing else changes in the host. The apps and the command line stay as they are until PR 13 and PR 14.

## 6. Tests

1. **Schema and hours** (`packages/facilities/test`):
   - each refusal of §2;
   - is it open, and when is the next change: weekday, weekend, closed days, overnight, Friday night into
     Saturday, Sunday night into Monday, and a run that starts on another day of the week.
2. **A scripted test domain** in `packages/sim-host/test/support.ts`: it runs given functions at given times
   inside its own handler, so a test can call request ports as a real domain does. PR 5 and PR 7 can use it
   too.
3. **Admission** (real host, full audit):
   - every result, per role; the order of the checks; entry exactly at opening and at closing time;
   - each caller mistake throws.
4. **Closing with people inside,** once by schedule and once by command: one `FacilityClosed` arrives, the
   scripted domain that owns the occupants calls `leave`, and the place is empty at the end of the same
   instant. An entry in between gets `closed`. The scheduled closing after a manual one sends nothing.
5. **Property test:** random entries, exits, openings and closings against a simple model. After every step
   the results and the counts match, and no count exceeds its capacity.
6. **Command:** closing at 15:00 lasts until the next opening; ignored for a home and for an unknown
   facility; replaying the command log gives the same minute hashes.
7. **The real district for 7 days:** every facility is open exactly as its hours say, checked each minute
   against the pack, with invariants on.
8. **Save, load and continue** while places are occupied gives the same minute hashes as an uninterrupted run.
9. **Data only** (AR6): a test pack with an added `bakery` type works without a code change.
10. **Dependency fixtures:** `contracts → world` and `contracts → data` pass; `facilities → sim-host` and
    `contracts → facilities` fail.

**Where they live.** Tests 2 to 9 go in `packages/sim-host/test`. They need both the host and the domain, and
`sim-host` is the package that puts the two together. Tests in `packages/facilities` cannot do it, because a
domain may not import `sim-host`. `testkit` and its dependency rules stay as they are.

Plus the usual full checks. Existing golden values must not change.

## 7. Corrections to the approved docs

Made in the same PR as this plan:

| Was | Now | Why |
| --- | --- | --- |
| `requestEntry(traveller, facility, activity, role, t)` | No `role`, no `t` | The data gives the role, and the domain has the clock, so a caller cannot get either wrong |
| `findCandidates(activity, near, k)`, by walking distance | `placesFor(activity)`, in index order | Walking distances belong to mobility (PR 7), which facilities may not import. Citizens ask mobility for travel times anyway, and the district has at most three places per activity |
| `minStaff`, "not used yet" | Not added | Data that nothing reads cannot be checked. Staffed opening adds it when it is built |
| `createCityModules(config, packs)` | `createCityModules()` | See §5 |
| Scenario tests of real domains in `packages/testkit` | In `packages/sim-host/test` | `testkit` may not import domains, and the host already may (§6). Also corrected in PHASE_1_VALIDATION |

`ARCHITECTURE.md` §5 is updated here too: the arrows from `contracts` to `data` and `world`, and rule 4. The
PR 4 code adds the matching dependency rules and fixtures.

## 8. Not included

Staffed opening, so staff cannot enter before opening time either; queues; holidays; a different opening time
per building; prices and wages (PR 5); showing any of this on screen (PR 12 and PR 13).
