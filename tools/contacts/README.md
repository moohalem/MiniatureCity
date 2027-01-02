# @cityscape/contacts

Counts every night who touches whom in the picture of the large cities, and how far everybody is from where the simulation has them (PHASE_8_PLAN §9.1, T2). The cities and times are those of the last count of Phase 8, in `src/scenes.ts`.

```sh
pnpm build
pnpm contacts                      # everything, a scene on each processor
pnpm contacts "engines, old-town"  # only the scenes with this in their name, without the verdict
```

**The verdict.** Each line of the verdict is one goal of Phase 7 (criteria 3, 3a and 12, `src/judge.ts`). It fails if

- there are more than the goal allows, also if they were there before;
- there are more of one kind than in the last count, or a kind that the last count did not have.

Every contact is printed with its scene, time and place, so that it can be looked at.

**Two files, for two different things:**

- `last.json` is the last count, with its commit. It only shows what is new or more. **It never makes a contact acceptable.** Write it again with `pnpm contacts --save` after a change of the picture, in a pull request that says why the numbers changed.
- `exceptions.json` is what the owner accepted: `measure`, `kind`, `number`, `decision` (date and link) and `phase`. Only a decision of the owner may add a line. It begins empty, and every run lists it. The program only prints the phase: take the line out when that phase ends.

What it does not count: people who step into a house, a stairway or onto the road. `apps/web/test/life.test.ts` looks at some of that. Vehicles more than 120 m from their place for other reasons than people, such as a full junction, are not listed one by one, but they are in the share of vehicles off their place.
