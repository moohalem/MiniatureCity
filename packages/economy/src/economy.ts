/**
 * The economy domain (PHASE_1_ARCHITECTURE.md §5.2, ADR-037): households earn wages and pay for
 * visits. Money moves only through `post`, from one account to another, so none appears or
 * disappears. Every account starts at 0, so all balances always add up to 0.
 */
import { CORE_PACK_ID, DOMAIN_ORDER, eventKinds, type DomainModule } from '@cityscape/contracts';
import { DAY, defineSchema, HOUR, KernelError, MAX_INDEX, requireRange, WEEK_DAYS, type Duration, type Table } from '@cityscape/kernel';
import type { WorldView } from '@cityscape/world';
import { z } from 'zod';
import { economySchema, type EconomyData } from './money.js';
import type { EconomyPorts } from './ports.js';

const NAME = 'economy';

/** Account 0 is the world outside the city. Then one per facility (homes never use theirs), then one per household. */
const ACCOUNT = defineSchema({ name: 'account', version: 1, columns: { balance: 'f64' } } as const);
const EXTERNAL = 0;
/** One row per movement of money. `reason` is an index into `POSTING_REASONS`. */
const POSTING = defineSchema({ name: 'posting', version: 1, columns: { time: 'f64', from: 'u32', to: 'u32', amount: 'f64', reason: 'u8' } } as const);
export const POSTING_REASONS = Object.freeze(['savings', 'funding', 'wage', 'purchase'] as const);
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
  let now!: () => number;
  /** The number of shifts at a facility. Job `n` of a place has shift `n` modulo this number. */
  let shiftsAt!: (facility: number) => number;
  let start!: () => void;
  /** The first row in `positions` of each facility. */
  let firstPosition!: readonly number[];
  /** The row in `positions` of each citizen with a job. Made from the table when it is first needed, and not saved. */
  let jobs: number[] | undefined;

  const balanceOf = (account: number): number => accounts.view().col('balance').get(account);
  /** A business is a facility with staff places. */
  const businessAccount = (facility: number): number => {
    requireRange(Number.isInteger(facility) && facility >= 0 && facility < world.facilityCount && world.capacity(facility, 'staff') > 0, `no business ${facility}`);
    return 1 + facility;
  };
  const householdAccount = (household: number): number => {
    const account = 1 + world.facilityCount + household;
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
  const post = (from: number, to: number, amount: number, reason: (typeof POSTING_REASONS)[number]): void => {
    requireRange(Number.isSafeInteger(amount) && amount > 0, `not an amount in cents: ${amount}`);
    const less = exact(balanceOf(from) - amount);
    const more = exact(balanceOf(to) + amount);
    const row = postings.count;
    postings.alloc();
    postings.col('time')[row] = now();
    postings.col('from')[row] = from;
    postings.col('to')[row] = to;
    postings.col('amount')[row] = amount;
    postings.col('reason')[row] = POSTING_REASONS.indexOf(reason);
    accounts.col('balance')[from] = less;
    accounts.col('balance')[to] = more;
  };

  /** Every filled position gets a full week's wage. The external account pays what the business cannot. */
  const payWages = (facility: number): void => {
    const { facility: at, wage, citizen, household } = positionColumns();
    const filled: number[] = [];
    let total = 0;
    for (let p = 0; p < positions.count; p++) {
      if (at.get(p) !== facility || citizen.get(p) === 0) continue;
      filled.push(p);
      total += wage.get(p);
    }
    if (filled.length === 0) return;
    const business = businessAccount(facility);
    const missing = exact(total) - balanceOf(business);
    if (missing > 0) post(EXTERNAL, business, missing, 'funding');
    for (const p of filled) post(business, householdAccount(household.get(p)), wage.get(p), 'wage');
  };
  const positionColumns = () => {
    const view = positions.view();
    return { facility: view.col('facility'), wage: view.col('wage'), citizen: view.col('citizen'), household: view.col('household') };
  };

  const read: EconomyPorts['read'] = {
    price,
    balance: (household) => balanceOf(householdAccount(household)),
    discretionaryBudget: (household) => Math.max(0, balanceOf(householdAccount(household)) - data.reserve),
    positionOf: (citizen) => {
      const p = positionOf(citizen);
      if (p < 0) return undefined;
      const { facility, wage } = positionColumns();
      const at = facility.get(p);
      return { facility: at, wage: wage.get(p), shift: shiftOf(at, p) };
    },
  };
  const request: EconomyPorts['request'] = {
    openHousehold: (household, savings) => {
      const account = accounts.count;
      const next = account - 1 - world.facilityCount;
      requireRange(household === next, `household ${household} opened out of order: the next one is ${next}`);
      requireRange(Number.isSafeInteger(savings) && savings >= 0, `not an amount in cents: ${savings}`);
      exact(balanceOf(EXTERNAL) - savings);
      accounts.alloc();
      if (savings > 0) post(EXTERNAL, account, savings, 'savings');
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
      post(payer, business, cents, 'purchase');
      return 'paid';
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
      shiftsAt = (facility) => {
        const { id } = types[world.facilityType(facility)] as { id: string };
        const shifts = Object.hasOwn(work, id) ? work[id]!.length : 0;
        if (shifts === 0) throw new KernelError('range', `the facility type '${id}' has staff, but no working hours`);
        return shifts;
      };
      const wageAt = (facility: number): number => {
        const { id } = types[world.facilityType(facility)] as { id: string };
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
      ctx.events(EVENTS, () => {
        for (let f = 0; f < world.facilityCount; f++) payWages(f);
      });
      ctx.exposePorts<EconomyPorts['read'], EconomyPorts['request']>({ read, request });
      start = () => {
        accounts.alloc();
        for (let f = 0; f < world.facilityCount; f++) {
          accounts.alloc();
          for (let n = world.capacity(f, 'staff'); n > 0; n--) {
            const p = positions.count;
            positions.alloc();
            positions.col('facility')[p] = f;
            positions.col('wage')[p] = wageAt(f);
          }
        }
        const friday = (FRIDAY - ctx.config.startDayOfWeek + WEEK_DAYS) % WEEK_DAYS;
        ctx.scheduler.every(WEEK, (friday * DAY + PAY_TIME) as Duration, EVENTS.ids.payday, 0);
      };
    },
    init: () => start(),
    checkInvariants() {
      const problems: string[] = [];
      const posted = Array.from({ length: accounts.count }, () => 0);
      const view = postings.view();
      const [from, to, amount] = [view.col('from'), view.col('to'), view.col('amount')];
      for (let i = 0; i < postings.count; i++) {
        posted[from.get(i)]! -= amount.get(i);
        posted[to.get(i)]! += amount.get(i);
      }
      posted.forEach((sum, account) => {
        const balance = balanceOf(account);
        if (balance !== sum) problems.push(`account ${account} holds ${balance}, but its postings add up to ${sum}`);
        if (account !== EXTERNAL && balance < 0) problems.push(`account ${account} is below 0: ${balance}`);
      });
      return problems;
    },
  };
}
