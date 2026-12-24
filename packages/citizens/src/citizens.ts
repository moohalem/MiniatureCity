/**
 * The citizens domain (PHASE_1_ARCHITECTURE.md §5.2). For now it only creates the people: when a run
 * starts, every household gets a home and its savings, every student a school seat and every adult a
 * job, and everybody is at home. Nothing here is random, so a pack always gives the same people.
 *
 * Jobs and money belong to `economy`, and who is inside a building to `facilities`.
 */
import { CORE_PACK_ID, DOMAIN_ORDER, type DomainModule } from '@cityscape/contracts';
import type { EconomyPorts } from '@cityscape/economy/ports';
import type { FacilitiesPorts } from '@cityscape/facilities/ports';
import { defineSchema, KernelError, type Table } from '@cityscape/kernel';
import type { CapacityRole, WorldView } from '@cityscape/world';
import { householdsSchema, LIFE_STAGES } from './households.js';

const NAME = 'citizens';

/** `home` is a facility. Rows are never freed (ADR-033), so indexes are stable, here and in `citizen`. */
const HOUSEHOLD = defineSchema({ name: 'household', version: 1, columns: { home: 'u32' } } as const);
/** `stage` is an index into `LIFE_STAGES`. `school` is 0 without a seat, or the facility's index + 1. */
const CITIZEN = defineSchema({ name: 'citizen', version: 1, columns: { household: 'u32', stage: 'u8', school: 'u32' } } as const);

export function createCitizens(): DomainModule {
  let world!: WorldView;
  let households!: Table<typeof HOUSEHOLD, string>;
  let citizens!: Table<typeof CITIZEN, string>;
  let createPeople!: () => void;

  /** The capacity for `role` of every facility. */
  const room = (role: CapacityRole): number[] => Array.from({ length: world.facilityCount }, (_, f) => world.capacity(f, role));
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
  /** People per facility, counted from the stored rows: who lives there, or who has a seat there. */
  const countPeople = (role: 'resident' | 'student'): number[] => {
    const counts = Array.from({ length: world.facilityCount }, () => 0);
    const [household, school] = [citizens.view().col('household'), citizens.view().col('school')];
    const home = households.view().col('home');
    for (let c = 0; c < citizens.count; c++) {
      const place = role === 'resident' ? home.get(household.get(c)) : school.get(c) - 1;
      if (place >= 0) counts[place]! += 1;
    }
    return counts;
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.citizens,
    requires: ['facilities', 'economy'],
    register(ctx) {
      world = ctx.world;
      const kinds = householdsSchema.parse(ctx.packs.get(CORE_PACK_ID)?.sections['households']);
      households = ctx.createTable(HOUSEHOLD);
      citizens = ctx.createTable(CITIZEN);
      const facilities = ctx.portsOf<FacilitiesPorts>('facilities');
      const economy = ctx.portsOf<EconomyPorts>('economy');

      createPeople = () => {
        const [homes, schools, businesses] = [placesWith('resident'), placesWith('student'), placesWith('staff')];
        const [beds, seats] = [room('resident'), room('student')];
        /** The home at which the next household starts to look, so that homes take turns. */
        let turn = 0;
        for (const { id, count, members, savings } of kinds) {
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
            economy.request.openHousehold(household, savings);

            for (const stage of members) {
              const citizen = citizens.count;
              citizens.alloc();
              citizens.col('household')[citizen] = household;
              citizens.col('stage')[citizen] = LIFE_STAGES.indexOf(stage);
              if (stage === 'student') {
                const school = nearestFirst(home, schools).find((f) => seats[f]! > 0) ?? fail('no school has a free seat');
                seats[school]! -= 1;
                citizens.col('school')[citizen] = school + 1;
              }
              if (stage === 'adult' && !nearestFirst(home, businesses).some((f) => economy.request.hire(citizen, household, f) === 'hired')) fail('no business has a vacancy');
              const entry = facilities.request.requestEntry(citizen, home, 'sleep');
              if (entry !== 'admitted') fail(`citizen ${citizen} cannot sleep at home (${entry})`);
            }
          }
        }
      };
    },
    init: () => createPeople(),
    checkInvariants() {
      const problems: string[] = [];
      for (const table of [households, citizens]) if (table.count !== table.highWater) problems.push(`'${table.schema.name}' freed a row`);
      for (const role of ['resident', 'student'] as const) {
        countPeople(role).forEach((n, f) => {
          if (n > world.capacity(f, role)) problems.push(`facility ${f} has ${n} as ${role}, more than ${world.capacity(f, role)}`);
        });
      }
      return problems;
    },
  };
}
