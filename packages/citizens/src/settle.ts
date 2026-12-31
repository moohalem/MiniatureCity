/**
 * When a run starts, every household gets a home and its savings, every student a school seat and every adult a job with a
 * shift. Chance only decides who has a car, and where people of a generated city look for work. The rest of a household follows from the pack and the city.
 */
import { KernelError, type DayKind } from '@cityscape/kernel';
import type { CapacityRole } from '@cityscape/world';
import { ACTIVITIES } from './day.js';
import { LIFE_STAGES } from './households.js';
import type { People } from './people.js';

/** Creates everybody, asleep at home. `setWake` gives each of them their first event. */
export function settle(people: People, setWake: (citizen: number) => void): void {
  const {
    world, kinds, householdLists, hasCar, worksAnywhere, jobOrder, room, shiftsAt, hungerAtStart, portions, templates, households, citizens, outings, facilities, economy, mobility,
    dutyOf,
  } = people;
  /** Facilities with room for `role`, in world order. */
  const placesWith = (role: CapacityRole): number[] => room(role).flatMap((n, f) => (n > 0 ? [f] : []));
  /** `places` from the nearest to the farthest in a straight line; ties go to the lower index. */
  const nearestFirst = (from: number, places: readonly number[]): number[] => {
    const distance = (to: number): number => {
      const [a, b] = [world.entrance(from, 0), world.entrance(to, 0)];
      const [dx, dy] = [world.nodeX(a) - world.nodeX(b), world.nodeY(a) - world.nodeY(b)];
      return dx * dx + dy * dy;
    };
    return places.toSorted((a, b) => distance(a) - distance(b) || a - b);
  };
  /** In a generated city, people look for work everywhere, and in the district near home. */
  const inOrder = (citizen: number, home: number, places: readonly number[]): number[] =>
    worksAnywhere ? places.map((f) => ({ f, order: jobOrder(citizen, f) })).sort((a, b) => a.order - b.order || a.f - b.f).map(({ f }) => f) : nearestFirst(home, places);
  /** One parent is there for the small children on days off, and one starts work after they are at school. */
  const clashes = (a: { days: DayKind; hours: readonly [string, string] }, b: typeof a): boolean =>
    a.days === b.days && (a.days === 'weekend' || [a, b].every(({ hours }) => hours[0] < templates.study[0]));

  const [homes, schools, businesses] = [placesWith('resident'), placesWith('student'), placesWith('staff')];
  const [beds, seats] = [room('resident'), room('student')];
  /** The shifts of each facility that nobody has yet. With fewer jobs than shifts, the last ones stay unused. */
  const empty = room('staff').map((jobs, f) => (jobs > 0 ? shiftsAt(f).slice(0, jobs).map((_, shift) => shift) : []));
  /** The home at which the next household starts to look, so that homes take turns. */
  let turn = 0;
  /** Families with small children choose first, because not every two jobs suit the parents. */
  const lists = Array.from({ length: householdLists }, () => kinds).flat().sort((a, b) => Number(b.members.includes('child')) - Number(a.members.includes('child')));
  for (const { id, count, members, savings, rent } of lists) {
    for (let n = 0; n < count; n++) {
      const household = households.count;
      const fail = (what: string): never => {
        throw new KernelError('range', `household ${household} ('${id}') does not fit in the district: ${what}`);
      };

      const home = [...homes.slice(turn), ...homes.slice(0, turn)].find((f) => beds[f]! >= members.length) ?? fail('no home has enough room');
      beds[home]! -= members.length;
      turn = homes.indexOf(home) + 1;
      households.alloc();
      households.col('home')[household] = home;
      households.col('portions')[household] = portions.start * members.length;
      const pupils = members.filter((stage) => stage === 'student' || stage === 'child').length;
      const retired = members.filter((stage) => stage === 'retiree').length;
      economy.request.openHousehold(household, savings, { people: members.length, retired, children: pupils, rent, car: hasCar(household) });

      /** The job of the first adult. */
      let partner: ReturnType<typeof dutyOf>;
      let school: number | undefined;
      const first = members.indexOf('adult');
      const driver = hasCar(household) ? citizens.count + (first < 0 ? members.indexOf('retiree') : first) : undefined;
      for (const stage of members) {
        const citizen = citizens.count;
        citizens.alloc();
        outings.alloc();
        citizens.col('household')[citizen] = household;
        citizens.col('stage')[citizen] = LIFE_STAGES.indexOf(stage);
        if (stage === 'student' || stage === 'child') {
          // All of a household go to the same school.
          school ??= nearestFirst(home, schools).find((f) => seats[f]! >= pupils) ?? fail('no school has enough free seats');
          seats[school]! -= 1;
          citizens.col('school')[citizen] = school + 1;
        }
        citizens.col('activity')[citizen] = ACTIVITIES.indexOf('sleep');
        citizens.col('hunger')[citizen] = hungerAtStart;
        if (stage === 'adult') {
          // First, one person for each shift: a place without staff does not open.
          const possible = (f: number): number[] => shiftsAt(f).flatMap((shift, i) => (members.includes('child') && partner && clashes(partner, shift) ? [] : [i]));
          const waiting = businesses.filter((f) => possible(f).some((shift) => empty[f]!.includes(shift)));
          const hired =
            waiting.length > 0
              ? inOrder(citizen, home, waiting).some((f) => economy.request.hire(citizen, household, f, possible(f).filter((shift) => empty[f]!.includes(shift))) === 'hired')
              : inOrder(citizen, home, businesses).some((f) => economy.request.hire(citizen, household, f, possible(f)) === 'hired');
          if (!hired) fail('no business has a vacancy');
          const { facility, shift } = economy.read.positionOf(citizen)!;
          partner ??= dutyOf(citizen);
          empty[facility] = empty[facility]!.filter((s) => s !== shift);
        }
        const entry = facilities.request.requestEntry(citizen, home, 'sleep');
        if (entry !== 'admitted') fail(`citizen ${citizen} cannot sleep at home (${entry})`);
        if (citizen === driver) mobility.request.giveCar(citizen, home);
        setWake(citizen);
      }
    }
  }
}
