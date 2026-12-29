# Cityscape 3.0: Event System

**Status:** Accepted by the owner on 2026-12-26 (ADR-043). Phase 7 step 6 built the framework and the bus breakdown; the other events follow in steps 7 to 9 · **Package:** `packages/cityevents` · **Built in:** the second half of
Phase 7 (`DEVELOPMENT_ROADMAP.md`)

Sections 1 to 7 say what 3.0 builds. Section 8 lists what can come later; nothing in it belongs to 3.0. The detailed plan of Phase 7 comes after
Phase 6 is built, and it decides the details that are left open here.

Three different things are called "events" in a simulation:

| Term | What it is | Owner |
| --- | --- | --- |
| **City event** | Something that happens in the city, with a beginning, an end and consequences: a concert, a fire alarm, a bus breakdown | `cityevents` |
| **Message** | A notification from one domain to others (`SIMULATION_DESIGN.md` §3, `ARCHITECTURE.md` §7.1) | The domain that sends it |
| **DES event** | A scheduled callback in the scheduler | kernel |

---

## 1. Requirements for 3.0

| ID | Requirement |
| --- | --- |
| E-1 | Three events: bus breakdown, park concert and fire alarm. A fourth, the small car bump, is optional and the first to be removed if Phase 7 exceeds its budget. |
| E-2 | Each event has a place, a severity where it matters, stages, a beginning and an end. It always ends, and leaves nothing behind. |
| E-3 | Events reuse the systems that exist: opening hours, plans for the day, lines, traffic and routes. |
| E-4 | A new event type that needs only the effects of §4 is an entry in a data file. |
| E-5 | Random events can be switched on or off for each run. The same seed gives the same events. Any event can also be started by command. |
| E-6 | Nobody is hurt, nobody dies (ADR-044), and nothing is destroyed. |

---

## 2. The framework

**One table.** Each row is one event: its type, its place, its stage, when it began and when it ends at the latest, and its severity if the type has one. It is saved like every
other table. Rows of finished events stay for some time, and they are the event log (§6).

**One list of event types,** in a data pack. An entry says how likely the event is on a day, at which types of buildings or places and at what hours it can happen, how long it takes, and which of
the effects of §4 it has. These are plain values. There are no formulas or conditions in the data.

**Stages.** An event is planned, active or over. An event that needs a service vehicle waits for it while it is active. If the vehicle does not come in time, a
time limit ends the event anyway.

**Where events come from:**

- **Dice:** once a day for each type, with keyed random numbers from the seed, the day and the type. So a new type does not change when the
  others happen. A concert is known before people plan their day at 03:00.
- **A command** starts an event of a type at a place. Commands are recorded, so a replay gives the same run.

**The switch.** Each run says in its configuration whether random events happen. Without them, commands still work, and everybody lives exactly as before Phase 7
added events. The tests and benchmarks of earlier phases run without random events, so they keep their meaning.

---

## 3. Ownership

- `cityevents` owns the events. It knows the world, and imports no other domain (`ARCHITECTURE.md` §5.1).
- `facilities`, `citizens` and `mobility` read which effects are active now, through a read port, and hear by message when that changes. Each of them decides what
  the effect means for its own state.
- `mobility` owns the service vehicle, like every other vehicle.
- There is no separate `emergency` domain. The nearest station sends its vehicle, and that needs no dispatcher.

---

## 4. The four effects

| Effect | Who reads it | What happens |
| --- | --- | --- |
| **A building is closed** | `facilities` | Everybody inside leaves and decides what to do next, as when a building closes today. Nobody goes in |
| **A crowd is invited** | `citizens`, `facilities` | Going there is one of the outings that people can choose for the day. The place has room for more people |
| **A bus is out of service** | `mobility` | Its trip ends at a stop. Everybody aboard gets off and looks for another way. The next trip is not affected |
| **A street is slower** | `mobility` | Cars and buses pass one line at a crossing with larger gaps. Nobody looks for another way |

In the other documents, such an effect is called an *imposition*.

**Effects are read, not applied and undone.** A building is closed if its hours say so, or if an active event says so. When the event is over, nothing has to be
repaired, so nothing can be forgotten. If two events close the same building, it opens after the last of them.

**A building opens again when staff come.** The end of an event allows it, and nobody has to give a command. But today, when a building closes, work is over for the day for everybody who
works there. So a shop or a café opens with its next shift, and an office, which has one shift, on the next working day. Whether workers go back in on the same day would be
new behaviour. The plan of the second half of Phase 7 asks the owner.

**The service vehicle** drives from its station to a place, stays there, and drives back. It uses the streets and drive times of the cars, and it may pass waiting cars and red lights.
Its look is the only difference between a fire engine and a police car. Nobody of the city is its crew.

---

## 5. The events of 3.0

| Event | Course | Effects |
| --- | --- | --- |
| **Bus breakdown** | A bus has a problem at a stop. All get off and take the next bus or another way. The bus is gone after a while | A bus is out of service |
| **Park concert** | On some days, a park has a concert in the evening. People choose it when they plan their day, alone, with family or with friends. A stage and the audience can be seen in the park. It is free | A crowd is invited |
| **Fire alarm,** in a shop, a café or an office | Smoke and an alarm. Everybody inside walks out. A fire engine comes and stays for a while. When it is over, the building opens again by itself, as soon as staff come (§4) | A building is closed, and a service vehicle comes |
| **Small car bump** (optional) | Two cars stop on a street, and the traffic there is slower. A police car comes, and all drive on | A street is slower, and a service vehicle comes |

**Limits of these events:**

- **Fire alarm:** no fire that spreads, no injuries, no lasting damage, and no detailed work of the fire brigade. Homes and schools have none: homes never close, and small
  children wait in the school for a parent.
- **Car bump:** it is always an event with its own dice or command. It never follows from two vehicles that overlap in the picture. Keeping people and vehicles
  apart is a separate piece of work, in the first half of Phase 7. It prevents nearly every contact that no event has asked for, at 1× and 5× (ADR-045).
- **How often:** about one to three events a day in the whole city. The plan sets the numbers.

---

## 6. Event log

The table of §2 answers which events there are and were, with place, time and whether they are over. The page shows them as a simple list. Nothing in
the simulation waits for this list. Notifications and filters are not part of Phase 7.

---

## 7. Acceptance criteria

| ID | Criterion |
| --- | --- |
| EV-1 | Each event type of 3.0 passes a scenario test from its beginning to its end (`ARCHITECTURE_VALIDATION.md`, scenarios 3 to 6). |
| EV-2 | When an event is over, no effect of it is left: buildings follow their hours, streets and lines work as before, and the service vehicle is back at its station. |
| EV-3 | Two events at one place work together: a building that two of them close opens after the last one. |
| EV-4 | The same seed gives the same events in Node and Chromium, and after saving and loading in the middle of an event. A further event type does not change when the others happen. |
| EV-5 | 30 days with events in each city: their number fits the chances in the data, and every event ends within its time limit. |
| EV-6 | A new event type with the effects of §4 needs only data (test fixture). |
| EV-7 | Event processing takes at most 0.2 ms of CPU per game second on average with 20 active events (M1 Pro). The limits of earlier phases for the speed of the simulation also hold with events, and at the end of a concert. |
| EV-8 | With random events off, and without a command, none happens, and people and vehicles do exactly the same as in a build without events. |

---

## 8. Possible after 3.0

None of this is promised. It is here so that 3.0 does not make it impossible, and nothing in 3.0 is built for it in advance.

**More events with the effects that exist.** These should mostly be data: street markets, festivals and seasonal celebrations, sports, community celebrations.

**Events that need something new:**

| Event | What it needs first |
| --- | --- |
| Medical emergencies, and accidents with injuries in traffic or at work | The owner's approval, a small health state for citizens (ADR-044), hospitals, and rules for the job, the family and the small children of somebody who is away for days |
| Burglary, theft and other crime | Rules for who does it and what follows. If somebody is hurt, also what the row above needs |
| Closed streets, construction, flooding | Another way for buses, whose routes are fixed, and for people on foot, whose whole walk is fixed when they leave |
| Closed stops and train disruptions, strikes | People who know that a line does not run |
| Extra buses and taxis | An event so large that the lines are not enough |
| Power outages, storms | Effects on a whole area |
| Protests, traffic violations | New behaviour, and the owner's decision about the subject |
| Concerts with tickets in an arena | An arena, booking, and prices |

**Hospitals and venues.** The owner wants hospitals, and venues for sports and concerts, to be easy to add after 3.0. The reduced design allows it, and nothing has to be prepared:

- **A building type is data:** its hours, its activities, and its room for staff, visitors, residents and students. In a trial on the code of Phase 6, a hospital and an arena were added to copies of the data packs
  only. In two generated cities, staff opened them, visitors came, a command closed the arena, and no invariant was broken.
- **Events do not know parks.** An event has a place, which can be any building, and the effects of §4 are the same everywhere. That the concert of 3.0 is in a park stands in its entry in the list, and not in the code.
- **What a real hospital or arena still needs** is added beside what exists: patients who stay overnight (a new role, and what the table says about medical emergencies), work shifts past midnight, a type that stands
  once in a city (today, numbers count for each 1,000 people), a building larger than one lot, its own look, and tickets.

**Injuries always end in recovery.** Nobody dies in any of these events (ADR-044).

**More depth:** accident chances that depend on rain and traffic, events that cause other events, fire that spreads, buildings that stay damaged, crews
with shifts and patrols, onlookers and witnesses who call for help. An earlier version of this document describes these in detail, as a source of ideas:
[EVENT_SYSTEM.md before ADR-043](https://github.com/moohalem/MiniatureCity/blob/b5000a5/docs/architecture/EVENT_SYSTEM.md).

**Saves.** Today, a save is refused as soon as a data pack has changed, so every new event type would end all older saves. Before event types are added to a
released 3.0, that rule needs an answer. Until then, each type gets a fixed number that never changes.
