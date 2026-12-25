/** The buildings of a generated city on their lots, and its bus route (PR_5_PLAN.md §2). */
import { createRng, err, ok, type Result } from '@cityscape/kernel';
import { CAPACITY_ROLES, type CapacityRole, type WorldIssue, type WorldParts } from '@cityscape/world';
import { mainStreet, round, shuffle, type Board, type BoardLot, type Place, type Street } from './board.js';
import type { Buildings, Character, CitySize } from './characters.js';
import type { FacilityTypeCapacity } from './district.js';

/** About how far apart the stops of the bus are, in metres. */
const STOP_DISTANCE = 400;
/** The types of the homes in the `core` pack. */
export const [APARTMENTS, HOUSE] = ['apartments', 'house'];

/** The node on a street that is `quarter` quarters of the way to its end. */
export type NodeOn = (street: Street, quarter: number) => number;

/** A building to be placed: the index of its type, and how many times the capacity of the type it has. */
interface Plan {
  readonly type: number;
  readonly times: number;
}

/** What stands in the city, in the order in which it is placed. */
interface Plans {
  readonly onMain: Plan[];
  readonly offMain: Plan[];
  readonly homes: Plan[];
}

function plansOf(buildings: Buildings, { apartments, mainStreet: share }: Character, { people }: CitySize, types: readonly FacilityTypeCapacity[]): Result<Plans, readonly WorldIssue[]> {
  const issues: WorldIssue[] = [];
  const typeOf = (id: string): number => {
    const type = types.findIndex((t) => t.id === id);
    if (type < 0) issues.push({ path: 'facilities', message: `no facility type '${id}'` });
    return Math.max(0, type);
  };
  const thousands = people / 1000;
  const some = (count: number, id: string, times = 1): Plan[] => {
    const type = typeOf(id);
    return Array.from({ length: count }, () => ({ type, times }));
  };
  const onMain: Plan[] = [];
  const offMain: Plan[] = [];
  for (const { type, count, times } of buildings.businesses) {
    const all = count * thousands;
    const main = round((share * all) / 100);
    onMain.push(...some(main, type, times));
    offMain.push(...some(all - main, type, times));
  }
  for (const { type, count, times } of [...buildings.schools, ...buildings.parks]) offMain.push(...some(count * thousands, type, times));

  const [large, small] = [APARTMENTS, HOUSE].map((id) => types[typeOf(id!)]?.capacity.resident ?? 1) as [number, number];
  const beds = buildings.beds * thousands;
  const blocks = round((beds * apartments) / 100 / large);
  const homes = [...some(blocks, APARTMENTS!), ...some(Math.max(0, Math.ceil((beds - blocks * large) / small)), HOUSE!)];
  return issues.length > 0 ? err(issues) : ok({ onMain, offMain, homes });
}

/** Every building takes one free lot. */
export function placeBuildings(
  board: Board,
  lots: readonly BoardLot[],
  place: Place,
  nodeOn: NodeOn,
  { buildings, character, size, types, seed }: { readonly buildings: Buildings; readonly character: Character; readonly size: CitySize; readonly types: readonly FacilityTypeCapacity[]; readonly seed: number },
): Result<WorldParts['facilities'], readonly WorldIssue[]> {
  const plans = plansOf(buildings, character, size, types);
  if (!plans.ok) return plans;
  const { onMain, offMain, homes } = plans.value;
  const rng = createRng(seed, 'buildings');
  const line = mainStreet(board);
  const isMain = ({ outline: [a, b] }: BoardLot): boolean => a![1] === line && b![1] === line;
  /** How far the middle of the front is from the middle of the street, on the board. Equal ones keep the order of the lots. */
  const fromMiddle = ({ outline: [a, b] }: BoardLot): number => Math.abs((a![0] + b![0]) / 2 - board.nx / 2);
  const main = lots.filter(isMain).sort((a, b) => fromMiddle(a) - fromMiddle(b));
  const others = lots.filter((lot) => !isMain(lot));
  if (onMain.length > main.length) return err([{ path: 'lots', message: `has ${main.length} on the main street, but ${onMain.length} buildings belong there` }]);
  const needed = onMain.length + offMain.length + homes.length;
  if (needed > lots.length || offMain.length > others.length) return err([{ path: 'lots', message: `has ${lots.length}, which is not enough for ${needed} buildings` }]);

  /** Takes a random one out of the free lots. */
  const take = (free: BoardLot[]): BoardLot => free.splice(rng.int(0, free.length), 1)[0]!;
  shuffle(onMain, rng);
  const sites = [...onMain.map((_, i) => main[i]!), ...offMain.map(() => take(others))];
  const free = [...main.slice(onMain.length), ...others];
  sites.push(...homes.map(() => take(free)));
  return ok([...onMain, ...offMain, ...homes].map(({ type, times }, i) => buildingOn(sites[i]!, place, nodeOn, type, capacityOf(types[type]!, times))));
}

const capacityOf = ({ capacity }: FacilityTypeCapacity, times: number): Record<CapacityRole, number> =>
  Object.fromEntries(CAPACITY_ROLES.map((role) => [role, capacity[role] * times])) as Record<CapacityRole, number>;

/** The middle 70% of the width of the lot, and from 20% to 70% of its depth. */
function buildingOn({ outline }: BoardLot, place: Place, nodeOn: NodeOn, type: number, capacity: Record<CapacityRole, number>): WorldParts['facilities'][number] {
  const [[as, at], [bs, bt], , [ds, dt]] = outline as readonly [BoardLot['outline'][0], BoardLot['outline'][0], BoardLot['outline'][0], BoardLot['outline'][0]];
  const inside = (width: number, depth: number) => place(as + (bs - as) * width + (ds - as) * depth, at + (bt - at) * width + (dt - at) * depth);

  const [s, t] = [(as + bs) / 2, (at + bt) / 2];
  const east = at === bt;
  const street = { i: Math.floor(s), j: Math.floor(t), east };
  // The nearest of the three points between the crossings. A half goes up, so to the east or the north.
  const quarter = Math.min(3, Math.max(1, round((east ? s - street.i : t - street.j) * 4)));
  return { type, footprint: [inside(0.15, 0.2), inside(0.85, 0.2), inside(0.85, 0.7), inside(0.15, 0.7)], entrances: [nodeOn(street, quarter)], capacity };
}

/** Along the main street from its west end to its east end, and back. */
export function busRoute(board: Board, blockWidth: number, nodes: WorldParts['nodes'], nodeOn: NodeOn): NonNullable<WorldParts['route']> {
  const { nx } = board;
  const j = mainStreet(board);
  /** The nodes of the street: each crossing, and the three points after it. */
  const street = Array.from({ length: 4 * nx + 1 }, (_, q) => (q % 4 === 0 ? j * (nx + 1) + q / 4 : nodeOn({ i: Math.floor(q / 4), j, east: true }, q % 4)));
  const parts = Math.max(1, round((nx * blockWidth) / STOP_DISTANCE));
  const there = Array.from({ length: parts + 1 }, (_, k) => 4 * round((k * nx) / parts));
  const end = street.length - 1;
  const back = there.slice(0, -1).reverse();
  return {
    path: [...street, ...street.slice(0, -1).reverse()].map((n) => nodes[n]!),
    stops: [...there.map((q) => ({ at: q, node: street[q]! })), ...back.map((q) => ({ at: 2 * end - q, node: street[q]! }))],
  };
}
