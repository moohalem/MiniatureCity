# PR 5 implementation plan: buildings, a bus, and 1,000 people

**Status:** accepted, and the code is written.

**Spec:** PHASE_2_PLAN §7, row 5; step 2.4 and A2-1 to A2-4 of DEVELOPMENT_ROADMAP; WG-4 of WORLD_GENERATION.

**Written against** PHASE_2_PLAN, and then checked against the code of PRs 1 to 4 (#54, #56, #57, and #58 at `7f4d83b`).

**How sure is this?** I tried all of it in throwaway code, on the streets, lots and remembered distances of PRs 1 to 4,
and with the city domains as they are. Numbers marked *trial* come from there.

## 1. Goal

You choose a town, and people live in it. Every building stands on a lot, a bus drives along the main street, and 1,000
people sleep, work, learn, eat and shop, as the 100 of the district do.

## 2. The rules

**The main street.** It is the line of the board that runs from west to east through the middle: line `round(ny / 2)`. A
half goes up, here and everywhere below. Step 3 of the streets takes none of its pieces away. *Trial: the share of
four-way junctions still fits in every city.*

**The bus** drives along the main street from the west edge to the east edge and back. The street is divided into `n` equal
parts, where `n` is its width on the board divided by 400 m, rounded (a half goes up), and at least 1. The stops are at the
crossings nearest to the ends of the parts: crossing `round(k × nx / n)` for `k` from 0 to `n`. A trip serves them on the way
east and again on the way back, so the west end is its first and its last stop. A town has 3 such places and a city 6. The
timetable and the bus come from `packs/core`, as now.

**Which buildings.** For each 1,000 people, a city gets as many places as ten districts, and a few more beds, in fewer and
larger buildings. A building with "times 10" has ten times the capacity that its type has in `packs/core`:

| Type | Per 1,000 people | Times | Places |
| --- | --- | --- | --- |
| School | 1 | 10 | 400 seats for 300 students |
| Office | 5 | 4 | 380 jobs |
| Grocery | 4 | 5 | 500 customers at a time |
| General store | 5 | 2 | 150 customers at a time |
| Café | 5 | 2 | 200 guests at a time |
| Homes | as many as are needed | 1 | 1,400 beds |

Together they have 620 jobs for 600 adults. A city of 10,000 has 10 schools with 400 seats, not 100 with 40. There are 1.4
beds per person, because a family needs one home with enough room for all of it, and small rests of beds stay free. *Trial
of the reviewer: a garden suburb of 10,000 needs at least 1.27.*

**What a character decides.** Two numbers, because the roadmap promises density and land-use mix:

| | Density: share of the beds in apartments | Land-use mix: share of the offices, shops and cafés on the main street |
| --- | --- | --- |
| `grid-city` | 80% | 60% |
| `old-town` | 60% | 30% |
| `garden-suburb` | 20% | 60% |

The other beds are in houses, and the other businesses are anywhere else. The number of apartments is their share of the
beds divided by 16, and the number of businesses on the main street is their share of each type; both are rounded to the
nearest whole number (a half goes up). The number of houses is the rest of the beds divided by 5, rounded up. So in an old
town of 1,000, 7 of the 19 businesses are on the main street, which is 37%.

**Where they go.** Each building takes one free lot, with random numbers from `createRng(seed, 'buildings')`:

1. The businesses of the main street, in random order: each takes the free lot there that is nearest to the middle of the
   street, measured on the board. If two are equally near, it is the one that comes first in the list of lots. So every city gets a centre.
2. The other businesses and the schools: any free lot that is not on the main street.
3. Apartments, then houses: any free lot.

The world lists the buildings in the order in which they are placed. So the seed changes where a home is, but not who
lives in which one of the list. A lot that stays free is open land. A lot is "on the main street" if its front is.

**The building on its lot.** Its outline is the middle 70% of the lot's width, and from 20% to 70% of its depth. Its
entrance is one of the three points between the two junctions of its street: the one nearest to the middle of the front,
measured on the board. If two are equally near, it is the one further to the east or north.

**The people.** A size says how many live there: 1,000 in a `town`, 10,000 in a `city`. It must be a multiple of 1,000.
`loadCity` turns that into the setting of PR 1: how many times the household list of `packs/core` (100 people) is used.
Nothing in `citizens` changes.

## 3. The code

- **`packs/cities`:** `people` for each size; `apartments` and `mainStreet` for each character; a section `buildings` with the table
  above and the 1.4 beds per person.
- **`worldgen`:** one new module for the buildings and the bus route. It uses the lots as `cutLots` gives them, on the
  board, where the first two points are the front. The step that removes streets leaves out the main street.
  `GENERATOR_VERSION` becomes 3. The measurements gain the number of buildings and the two shares above, read from the
  finished world. A business is on the main street if its entrance is a point of the bus route.
- **`sim-host`:** `loadCity` passes the facility types of `packs/core` to the generator, as it does for the district, and sets the
  number of households.
- **`apps/headless`:** `--city` gets `--character` and `--size`, which only work together. Without them, it runs the district.
- **`apps/web`:** the page shows the new measurements. The map already draws buildings, people and the bus.

**`packs/core`, the saved tables and the domains do not change.** So the promise of PHASE_2_PLAN §3 also holds for this PR:
every save of Phase 1 loads, and continues as before.

A lack of lots is an error, like every failed check. *Trial, 60 towns and 25 cities of each character: at least 246 lots
stay free in a town and 1,635 in a city. The fullest main street, in a grid city of 10,000, needs 114 lots and has at
least 148.*

## 4. Tests

1. **Every city is sound,** for 100 seeds of each character and size: the checks of PHASE_2_PLAN §5.1; no two buildings on a
   lot, and each inside its own; the numbers of §2; the measured shares are those of §2, rounded in the same way. WG-4: each building has an
   entrance on the network, its type has an activity, and the capacity for that activity is more than 0.
2. **Everybody has a place:** for each character and size, with seed 1, creating the run succeeds. So everybody has a home, and a
   job or a school if they need one. One seed is enough, because this depends on the numbers of buildings and their order.
3. **A living day (A2-4)** in a town of each character, seed 1: at 11:00 on Monday, everybody with a job or a school is there;
   nobody is awake and below 10% on the hour; no invariant is broken; saving at 08:10:23.456 and loading ends in the same state.
   The state after the day is a golden hash.
4. **Golden world hashes** for the three characters and two sizes, equal in Node and Chromium (A2-1). `generatedHashes` sets
   `householdLists` to 0 for this, so that it does not place 10,000 people only to read a world hash.
5. **The command line:** an unknown character or size, or only one of them, is refused. CI runs `verify --determinism` once for
   24 hours of a generated town.
6. **The page:** the smoke test of PR 1 opens a town, and one citizen in it sleeps at home.
7. **The district is unchanged:** `59587ac4`, `00ebf7ca`, and the Phase 1 save.

*Trial: tests 2 and 3 pass, test 3 with 6 seeds for each character. A day takes about 0.3 s, a week 2 s.*

## 5. What the trial says about life in a town

| 6 towns of each character | Grid city | Old town | Garden suburb |
| --- | --- | --- | --- |
| Walk to work, half of the people / 90% / longest (minutes) | 3 / 6 / 14 | 3 / 6 / 13 | 4 / 7 / 15 |
| Walk to school (minutes) | 6 / 11 / 14 | 6 / 10 / 13 | 7 / 12 / 17 |
| People who take the bus in a day, of 1,000 | 55 to 104 | 38 to 124 | 75 to 170 |

- **Few people take the bus in a town,** because it is 700 m wide and walking is faster. That is right, and nothing is tuned for
  it. In a city of 10,000 it was 490 to 790 people in a morning.
- **I first put the apartments around the centre.** With 10,000 people, that made long queues at the bus and full cafés, and some
  waited for hours. Homes anywhere are simpler, and that problem was gone: the longest journey of a morning took about 80
  minutes. PR 6 measures it again.

## 6. Simpler than the documents say

| The documents say | This plan | Why it is enough |
| --- | --- | --- |
| Zones for the land, and a solver that assigns types by suitability (W7) | A fixed number for each 1,000 people, and one share for the main street | Seven types, and two sizes that are whole thousands |
| Capacities from floor area and floors (W8) | The capacity of the type, times a whole number | Nothing uses floor area |
| Schools within 800 m of 90% of the homes (W7) | Not checked; the walk is shown in §5 | People already get the nearest school with a free seat |
| Large plots for schools | One lot for each building | Only the map shows the outline |
| A bus route that searches for demand (W11) | The main street | One route, and the centre is on it |

**Not in this PR:** new facility types, parks, a choice of the number of people, and the speed of 10,000 people (PR 6).
