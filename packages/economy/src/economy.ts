/**
 * The economy domain (PHASE_1_ARCHITECTURE.md §5.2, PHASE_8_PLAN.md §5, ADR-037 and ADR-047): households earn wages and pay for
 * visits, and everything regular is paid on payday (`payday.ts`). Money moves only through `post`, from one account to another, so none
 * appears or disappears. Every account starts at 0, so all balances always add up to 0.
 */
import { CORE_PACK_ID, DOMAIN_ORDER, eventKinds, type DomainModule } from '@cityscape/contracts';
import { DAY, defineSchema, HOUR, KernelError, MAX_INDEX, requireRange, WEEK_DAYS, type Duration, type Handle, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { z } from 'zod';
import { economySchema, type EconomyData } from './money.js';
import { billsOf, payday, POSTING_REASONS, type Home, type PostingReason, type Town, type Workplace } from './payday.js';
import type { EconomyPorts, LastWeek } from './ports.js';

const NAME = 'economy';

/**
 * Account 0 is the world outside the city. Then one per facility (homes never use theirs), one for the city, one for each company, and one per
 * household. `opening` is the balance just before the last payday, and `unpaid` counts the bills that were forgiven since then.
 */
const ACCOUNT = defineSchema({ name: 'account', version: 2, columns: { balance: 'f64', opening: 'f64', unpaid: 'f64' } } as const);
const OUTSIDE = 0;
/** One row per movement of money since the last payday, in the order of time. `reason` is an index into `POSTING_REASONS`. */
const POSTING = defineSchema({ name: 'posting', version: 2, columns: { time: 'f64', from: 'u32', to: 'u32', amount: 'f64', reason: 'u8' } } as const);
/** One row for each account: what it got (above 0) and paid (below 0) for each reason in the last full week, from payday to payday. Accounts that opened since then have no row yet. */
const WEEK_SUMS = defineSchema({
  name: 'week',
  version: 2,
  columns: { ...(Object.fromEntries(POSTING_REASONS.map((reason) => [reason, 'f64'])) as Record<PostingReason, 'f64'>), unpaid: 'f64' },
} as const);
/** One row for each household: its `HouseholdTerms`. */
const TERMS = defineSchema({ name: 'terms', version: 1, columns: { people: 'u32', retired: 'u32', children: 'u32', rent: 'u8', car: 'u8' } } as const);
/** One row per staff place; those of a facility stand next to each other. `citizen` is 0 if it is vacant, or the citizen's index + 1. */
const POSITION = defineSchema({ name: 'position', version: 1, columns: { facility: 'u32', wage: 'f64', citizen: 'u32', household: 'u32' } } as const);

const EVENTS = eventKinds(NAME, { payday: 4001 });
const WEEK = (WEEK_DAYS * DAY) as Duration;
const FRIDAY = 4;
const PAY_TIME = 12 * HOUR;

/** The economy needs only the ids: a facility's type number is a position in this list. */
const facilityTypeIds = z.array(z.object({ id: z.string() }));
/** Of the shifts of each facility type, it needs only how many there are. */
const shiftLists = z.object({ work: z.record(z.string(), z.array(z.unknown())) });

export function createEconomy(): DomainModule {
  let world!: WorldView;
  let data!: EconomyData;
  let accounts!: Table<typeof ACCOUNT, string>;
  let postings!: Table<typeof POSTING, string>;
  let positions!: Table<typeof POSITION, string>;
  let weeks!: Table<typeof WEEK_SUMS, string>;
  let terms!: Table<typeof TERMS, string>;
  let now!: () => number;
  /** The number of shifts at a facility. Job `n` of a place has shift `n` modulo this number. */
  let shiftsAt!: (facility: number) => number;
  let start!: () => void;
  /** The first row in `positions` of each facility. */
  let firstPosition!: readonly number[];
  /** The row in `positions` of each citizen with a job. Made from the table when it is first needed, and not saved. */
  let jobs: number[] | undefined;
  /** The type of each facility, and the types that are companies, in the order of the pack. */
  let typeOf!: (facility: number) => string;
  let companies!: readonly string[];
  /** Everybody who pays or is paid on payday. Made when it is first needed after somebody was hired or moved in, and not saved. */
  let town: Town | undefined;

  const balanceOf = (account: number): number => accounts.view().col('balance').get(account);
  const cityAccount = (): number => 1 + world.facilityCount;
  const firstHousehold = (): number => cityAccount() + 1 + companies.length;
  /** A business is a facility with staff places. */
  const businessAccount = (facility: number): number => {
    requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount && world.capacity(facility, 'staff') > 0, `no business ${facility}`);
    return 1 + facility;
  };
  const householdAccount = (household: number): number => {
    const account = firstHousehold() + household;
    requireRange(Number.isInteger(household) && household >= 0 && account < accounts.count, `no household ${household}`);
    return account;
  };
  const price = (activity: string): number => {
    const cents = Object.hasOwn(data.prices, activity) ? data.prices[activity] : undefined;
    if (cents === undefined) throw new KernelError('range', `the activity '${activity}' has no price`);
    return cents;
  };
  /** The citizen's row in `positions`, or -1. */
  const positionOf = (citizen: number): number => {
    requireRange(Number.isInteger(citizen) && citizen >= 0 && citizen <= MAX_INDEX, `not a citizen: ${citizen}`);
    return jobsNow()[citizen] ?? -1;
  };
  const jobsNow = (): number[] => {
    if (jobs === undefined) {
      jobs = [];
      const holder = positions.view().col('citizen');
      for (let p = 0; p < positions.count; p++) if (holder.get(p) > 0) jobs[holder.get(p) - 1] = p;
    }
    return jobs;
  };

  const shiftOf = (facility: number, p: number): number => (p - firstPosition[facility]!) % shiftsAt(facility);

  /** `cents`, if it is small enough to be exact. */
  const exact = (cents: number): number => {
    if (!Number.isSafeInteger(cents)) throw new KernelError('overflow', `${cents} cents is too much to be counted exactly`);
    return cents;
  };
  /** The only way money moves. It checks everything first, so a refused posting changes nothing. */
  const post = (from: number, to: number, amount: number, reason: PostingReason): void => {
    requireRange(Number.isInteger(amount) && amount > 0, `not an amount in cents: ${amount}`);
    exact(amount);
    const balance = accounts.col('balance');
    const less = exact(balance[from]! - amount);
    const more = exact(balance[to]! + amount);
    const row = postings.count;
    postings.alloc();
    postings.col('time')[row] = now();
    postings.col('from')[row] = from;
    postings.col('to')[row] = to;
    postings.col('amount')[row] = amount;
    postings.col('reason')[row] = POSTING_REASONS.indexOf(reason);
    balance[from] = less;
    balance[to] = more;
  };

  const townNow = (): Town => {
    if (town === undefined) {
      const { facility, wage, citizen, household } = positionColumns();
      const staff: { household: number; wage: number }[][] = Array.from({ length: world.facilityCount }, () => []);
      const wages = Array.from({ length: terms.count }, () => 0);
      for (let p = 0; p < positions.count; p++) {
        if (citizen.get(p) === 0) continue;
        staff[facility.get(p)]!.push({ household: householdAccount(household.get(p)), wage: wage.get(p) });
        wages[household.get(p)]! += wage.get(p);
      }
      const city = cityAccount();
      const workplaces = staff.flatMap((people, f): Workplace[] => {
        if (world.capacity(f, 'staff') === 0) return [];
        const company = companies.indexOf(typeOf(f));
        const payer = company >= 0 ? city + 1 + company : data.cityPays.includes(typeOf(f)) ? city : OUTSIDE;
        return [{ account: 1 + f, payer, costs: data.costs[typeOf(f)] ?? 0, staff: people }];
      });
      const view = terms.view();
      const homes = wages.map((all, h): Home => {
        const term = (column: 'people' | 'retired' | 'children' | 'rent' | 'car'): number => view.col(column).get(h);
        return { account: householdAccount(h), wages: all, people: term('people'), retired: term('retired'), children: term('children'), rent: term('rent'), car: term('car') === 1 };
      });
      town = { outside: OUTSIDE, city, companies: companies.map((_, i) => city + 1 + i), lines: world.lineCount, workplaces, homes };
    }
    return town;
  };
  /** Right after payday, adds up its payments and those of the week before it, and makes room for the next week. */
  const closeWeek = (): void => {
    while (weeks.count < accounts.count) weeks.alloc();
    const sums = POSTING_REASONS.map((reason) => weeks.col(reason).fill(0));
    const [from, to, amount, reason] = [postings.col('from'), postings.col('to'), postings.col('amount'), postings.col('reason')];
    const rows: Handle<'posting'>[] = [];
    postings.forEachLive((i, row) => {
      const column = sums[reason[i]!]!;
      column[from[i]!]! -= amount[i]!;
      column[to[i]!]! += amount[i]!;
      rows.push(row);
    });
    // The last one first, because the table gives out the row that was freed last. So the rows stay in the order of time.
    for (let i = rows.length - 1; i >= 0; i--) postings.free(rows[i]!);
    weeks.col('unpaid').set(accounts.col('unpaid').subarray(0, accounts.count));
    accounts.col('unpaid').fill(0);
    accounts.col('opening').set(accounts.col('balance'));
  };
  const positionColumns = () => {
    const view = positions.view();
    return { facility: view.col('facility'), wage: view.col('wage'), citizen: view.col('citizen'), household: view.col('household') };
  };

  const weekOf = (account: number): LastWeek => {
    const view = weeks.view();
    return Object.fromEntries([...POSTING_REASONS, 'unpaid' as const].map((column) => [column, account < weeks.count ? view.col(column).get(account) : 0])) as LastWeek;
  };
  const forgive = (account: number, amount: number): void => void (accounts.col('unpaid')[account]! += amount);
  const openAccount = (): void => void accounts.alloc();

  const read: EconomyPorts['read'] = {
    price,
    balance: (household) => balanceOf(householdAccount(household)),
    accountOf: (owner) => {
      const account = owner === 'city' ? cityAccount() : businessAccount(owner.business);
      return { balance: balanceOf(account), week: weekOf(account) };
    },
    lastWeek: (household) => weekOf(householdAccount(household)),
    discretionaryBudget: (household) => {
      const balance = balanceOf(householdAccount(household));
      const home = townNow().homes[household]!;
      return Math.max(0, balance - home.people * data.reserve - billsOf(home, data));
    },
    positionOf: (citizen) => {
      const p = positionOf(citizen);
      if (p < 0) return undefined;
      const { facility, wage } = positionColumns();
      const at = facility.get(p);
      return { facility: at, wage: wage.get(p), shift: shiftOf(at, p) };
    },
  };
  const request: EconomyPorts['request'] = {
    openHousehold: (household, savings, { people, retired, children, rent, car }) => {
      const next = terms.count;
      requireRange(household === next, `household ${household} opened out of order: the next one is ${next}`);
      requireRange(Number.isSafeInteger(savings) && savings >= 0, `not an amount in cents: ${savings}`);
      for (const n of [people, retired, children, rent]) requireRange(Number.isInteger(n) && n >= 0, `not a number of people, or a percentage: ${n}`);
      requireRange(rent <= 100, `more than the whole income for the rent: ${rent}%`);
      exact(balanceOf(OUTSIDE) - savings);
      openAccount();
      terms.alloc();
      terms.col('people')[household] = people;
      terms.col('retired')[household] = retired;
      terms.col('children')[household] = children;
      terms.col('rent')[household] = rent;
      terms.col('car')[household] = car ? 1 : 0;
      town = undefined;
      if (savings > 0) post(OUTSIDE, householdAccount(household), savings, 'savings');
    },
    hire: (citizen, household, facility, shifts) => {
      if (positionOf(citizen) >= 0) throw new KernelError('state', `citizen ${citizen} already has a job`);
      householdAccount(household);
      businessAccount(facility);
      const { citizen: holder } = positionColumns();
      const first = firstPosition[facility]!;
      for (let p = first; p < first + world.capacity(facility, 'staff'); p++) {
        if (holder.get(p) !== 0 || (shifts && !shifts.includes(shiftOf(facility, p)))) continue;
        jobsNow()[citizen] = p;
        town = undefined;
        positions.col('citizen')[p] = citizen + 1;
        positions.col('household')[p] = household;
        return 'hired';
      }
      return 'noVacancy';
    },
    purchase: (household, facility, activity) => {
      const payer = householdAccount(household);
      const business = businessAccount(facility);
      const cents = price(activity);
      if (balanceOf(payer) < cents) return 'insufficientFunds';
      post(payer, business, cents, activity === 'shop' ? 'purchase' : 'outing');
      return 'paid';
    },
    payFare: (household) => {
      const payer = householdAccount(household);
      if (data.fare === 0) return;
      if (balanceOf(payer) < data.fare) forgive(payer, data.fare);
      else post(payer, cityAccount(), data.fare, 'fare');
    },
  };

  return {
    name: NAME,
    order: DOMAIN_ORDER.economy,
    register(ctx) {
      world = ctx.world;
      now = () => ctx.clock.now;
      const sections = ctx.packs.get(CORE_PACK_ID)?.sections;
      data = economySchema.parse(sections?.[NAME]);
      const types = facilityTypeIds.parse(sections?.['facilityTypes']);
      const { work } = shiftLists.parse(sections?.['dayTemplates']);
      typeOf = (facility) => types[world.facilityType(facility)]!.id;
      companies = types.map(({ id }) => id).filter((id) => Object.hasOwn(data.costs, id));
      shiftsAt = (facility) => {
        const id = typeOf(facility);
        const shifts = Object.hasOwn(work, id) ? work[id]!.length : 0;
        if (shifts === 0) throw new KernelError('range', `the facility type '${id}' has staff, but no working hours`);
        return shifts;
      };
      const wageAt = (facility: number): number => {
        const id = typeOf(facility);
        const wage = Object.hasOwn(data.wages, id) ? data.wages[id] : undefined;
        if (wage === undefined) throw new KernelError('range', `the facility type '${id}' has staff, but no wage`);
        return wage;
      };
      // Also when a run is restored, so that a pack without a wage or working hours never gets as far as a run.
      for (let f = 0; f < world.facilityCount; f++) {
        if (world.capacity(f, 'staff') === 0) continue;
        wageAt(f);
        shiftsAt(f);
      }
      let places = 0;
      firstPosition = Array.from({ length: world.facilityCount }, (_, f) => (places += world.capacity(f, 'staff')) - world.capacity(f, 'staff'));
      accounts = ctx.createTable(ACCOUNT);
      postings = ctx.createTable(POSTING);
      positions = ctx.createTable(POSITION);
      weeks = ctx.createTable(WEEK_SUMS);
      terms = ctx.createTable(TERMS);
      ctx.events(EVENTS, () => {
        // Before payday, a workplace has got money only by selling. It began the week with what it had then.
        const [balance, opening] = [accounts.view().col('balance'), accounts.view().col('opening')];
        const sold = Array.from({ length: firstHousehold() }, (_, account) => balance.get(account) - opening.get(account));
        payday(townNow(), data, (account) => sold[account]!, { balance: balanceOf, pay: post, forgive });
        closeWeek();
      });
      ctx.exposePorts<EconomyPorts['read'], EconomyPorts['request']>({ read, request });
      start = () => {
        openAccount();
        for (let f = 0; f < world.facilityCount; f++) {
          openAccount();
          for (let n = world.capacity(f, 'staff'); n > 0; n--) {
            const p = positions.count;
            positions.alloc();
            positions.col('facility')[p] = f;
            positions.col('wage')[p] = wageAt(f);
          }
        }
        for (let i = 0; i <= companies.length; i++) openAccount();
        const friday = (FRIDAY - ctx.config.startDayOfWeek + WEEK_DAYS) % WEEK_DAYS;
        ctx.scheduler.every(WEEK, (friday * DAY + PAY_TIME) as Duration, EVENTS.ids.payday, 0);
      };
    },
    init: () => start(),
    checkInvariants() {
      const problems: string[] = [];
      const opening = accounts.view().col('opening');
      const posted = Array.from({ length: accounts.count }, (_, account) => opening.get(account));
      const view = postings.view();
      const [from, to, amount] = [view.col('from'), view.col('to'), view.col('amount')];
      for (let i = 0; i < postings.count; i++) {
        posted[from.get(i)]! -= amount.get(i);
        posted[to.get(i)]! += amount.get(i);
      }
      posted.forEach((sum, account) => {
        const balance = balanceOf(account);
        if (balance !== sum) problems.push(`account ${account} holds ${balance}, but it should be ${sum} by its last payday and the postings since then`);
        if (account !== OUTSIDE && balance < 0) problems.push(`account ${account} is below 0: ${balance}`);
      });
      return problems;
    },
  };
}
