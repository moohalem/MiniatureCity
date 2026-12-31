/**
 * The rules of payday (PHASE_8_PLAN.md §5.1 and §5.6, ADR-047): everything regular is paid here, once a week. It knows only
 * accounts and amounts. The domain gives it the books, and the tests a plain list.
 */
import type { EconomyData } from './money.js';

/** Why money moves. The number of a reason is its place in this list, so new ones go to the end. `purchase` is what people buy in shops, and `outing` a visit to a café, a pool and the like. */
export const POSTING_REASONS = Object.freeze([
  'savings', 'funding', 'wage', 'purchase', 'pension', 'childBenefit', 'costs', 'surplus', 'support', 'profit', 'rent', 'car', 'holiday', 'line', 'grant', 'fare', 'outing',
] as const);
export type PostingReason = (typeof POSTING_REASONS)[number];

export interface Books {
  balance(account: number): number;
  /** Moves an amount above 0 that the payer has. */
  pay(from: number, to: number, amount: number, reason: PostingReason): void;
  /** Counts what an account owes and nobody will ever ask for again. */
  forgive(account: number, amount: number): void;
}

/** A facility with staff. `payer` gives it what it is short: its company, the city or the world outside. */
export interface Workplace {
  readonly account: number;
  readonly payer: number;
  /** The running costs in percent of the sales. */
  readonly costs: number;
  readonly staff: readonly { readonly household: number; readonly wage: number }[];
}

/** What `economy` knows about the people of a household. `rent` is a percentage of the income. */
export interface HouseholdTerms {
  readonly people: number;
  readonly retired: number;
  /** Everybody who goes to school. */
  readonly children: number;
  readonly rent: number;
  readonly car: boolean;
}
export interface Home extends HouseholdTerms {
  readonly account: number;
  /** All wages of a week. */
  readonly wages: number;
}

export interface Town {
  readonly outside: number;
  readonly city: number;
  readonly companies: readonly number[];
  readonly lines: number;
  readonly workplaces: readonly Workplace[];
  readonly homes: readonly Home[];
}

/** `percent` of `cents`, rounded down. Exact for every amount, because it never multiplies the whole of it. */
export const share = (cents: number, percent: number): number => Math.floor(cents / 100) * percent + Math.floor(((cents % 100) * percent) / 100);

/** What a household gets in a week, and what it has to pay. */
export const incomeOf = ({ wages, retired, children }: Home, { pension, childBenefit }: EconomyData): number => wages + retired * pension + children * childBenefit;
export const rentOf = (home: Home, data: EconomyData): number => share(incomeOf(home, data), home.rent);
export const billsOf = (home: Home, data: EconomyData): number => rentOf(home, data) + (home.car ? data.car : 0);

const sum = <T>(items: readonly T[], amount: (item: T) => number): number => items.reduce((all, item) => all + amount(item), 0);

/** One payday. `sales` is what a workplace has sold since the last one. */
export function payday({ outside, city, companies, lines, workplaces, homes }: Town, data: EconomyData, sales: (account: number) => number, { balance, pay, forgive }: Books): void {
  const payIfAny: Books['pay'] = (from, to, amount, reason) => {
    if (amount > 0) pay(from, to, amount, reason);
  };
  /** Makes sure that an account has `needed`. The world outside always can. */
  const topUp = (account: number, needed: number, payer: number, reason: PostingReason): void => payIfAny(payer, account, needed - balance(account), reason);
  const wagesOf = ({ staff }: Workplace): number => sum(staff, ({ wage }) => wage);
  const costsOf = ({ account, costs }: Workplace): number => share(sales(account), costs);
  const payBills = (place: Workplace): void => {
    payIfAny(place.account, outside, costsOf(place), 'costs');
    for (const { household, wage } of place.staff) pay(place.account, household, wage, 'wage');
  };

  // The city. The outside gives what it is short, in one amount.
  const benefits = homes.map((home) => ({ to: home.account, pension: home.retired * data.pension, children: home.children * data.childBenefit }));
  const schools = workplaces.filter(({ payer }) => payer === city);
  topUp(city, sum(benefits, ({ pension, children }) => pension + children) + sum(schools, wagesOf) + lines * data.line, outside, 'grant');
  for (const { to, pension, children } of benefits) {
    payIfAny(city, to, pension, 'pension');
    payIfAny(city, to, children, 'childBenefit');
  }
  payIfAny(city, outside, lines * data.line, 'line');

  // Offices and schools sell nothing.
  for (const place of workplaces) {
    if (companies.includes(place.payer)) continue;
    topUp(place.account, wagesOf(place), place.payer, 'funding');
    payBills(place);
  }

  // Shops. Those that earned enough hand over the rest, then the company helps the others, and its owners come last.
  for (const company of companies) {
    const shops = workplaces.filter(({ payer }) => payer === company).map((place) => ({ place, needed: costsOf(place) + wagesOf(place) + data.till }));
    const short = shops.filter(({ place, needed }) => balance(place.account) < needed);
    for (const { place } of shops.filter((shop) => !short.includes(shop))) {
      payBills(place);
      payIfAny(place.account, company, balance(place.account) - data.till, 'surplus');
    }
    topUp(company, sum(short, ({ place, needed }) => needed - balance(place.account)), outside, 'funding');
    for (const { place, needed } of short) {
      topUp(place.account, needed, company, 'support');
      payBills(place);
    }
    payIfAny(company, outside, balance(company) - data.companyReserve, 'profit');
  }

  // Households pay what they have. The rest is forgiven.
  for (const home of homes) {
    const { account } = home;
    const bill = (amount: number, reason: PostingReason): void => {
      const paid = Math.min(amount, balance(account));
      payIfAny(account, outside, paid, reason);
      if (paid < amount) forgive(account, amount - paid);
    };
    bill(rentOf(home, data), 'rent');
    if (home.car) bill(data.car, 'car');
    payIfAny(account, outside, balance(account) - data.weeksToKeep * incomeOf(home, data), 'holiday');
  }
}
