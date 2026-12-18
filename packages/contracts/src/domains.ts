/**
 * Domain names and same-time order classes (ARCHITECTURE.md §5, SIMULATION_DESIGN.md §3.3).
 *
 * The order class is the `order` a domain's events are scheduled with and the domain order of the
 * kernel `StoreRegistry`: at one instant, events run by `(order, seq)`, so a facility closes before
 * citizens decide whether to enter it. Orders 0–999 are for domains; 1000 is the host's
 * housekeeping event (minute hash, invariant sampling; plan D4) and anything from 1000 up is
 * reserved for the host.
 *
 * `CITY_DOMAINS` is the closed set of production domains. Other tables (the test-only toy domain,
 * plan D5) are built with `defineDomains`, which applies the same rules.
 */
import { KernelError, requireRange } from '@cityscape/kernel';

/** SIMULATION §3.3: environment → cityevents → emergency → facilities → economy → citizens → mobility. */
export const DOMAIN_ORDER = Object.freeze({
  environment: 0,
  cityevents: 10,
  emergency: 20,
  facilities: 30,
  economy: 40,
  citizens: 50,
  mobility: 60,
} as const);

/** A production simulation domain (ARCHITECTURE §5 L2 packages). */
export type DomainName = keyof typeof DOMAIN_ORDER;

/** Order of the host's housekeeping event (kernel README; plan D4). */
export const HOUSEKEEPING_ORDER = 1000;
/** Highest order a domain may use; `HOUSEKEEPING_ORDER` and above belong to the host. */
export const MAX_DOMAIN_ORDER = HOUSEKEEPING_ORDER - 1;

/** Same identifier rule as kernel store, domain and message names. */
export const NAME_PATTERN = /^[a-z][A-Za-z0-9_]*$/;

/** A validated, frozen set of domains with their order classes. */
export interface DomainTable<D extends string> {
  /** Names in order-class order (ascending). */
  readonly names: readonly D[];
  /** Order class of `name`; throws `KernelError('range')` for a name not in the table. */
  orderOf(name: D): number;
  /** True when `name` is a domain of this table (a type guard for untrusted strings). */
  has(name: string): name is D;
}

/**
 * Validates and freezes a domain table. Throws `KernelError('range')` for an empty table, a name
 * not matching `NAME_PATTERN`, or an order that is not an integer in 0..MAX_DOMAIN_ORDER, and
 * `KernelError('state')` when two domains share an order class (same-time order must be total).
 */
export function defineDomains<const T extends Readonly<Record<string, number>>>(spec: T): DomainTable<keyof T & string> {
  requireRange(typeof spec === 'object' && spec !== null && !Array.isArray(spec), 'domain table must be an object');
  const names = Object.keys(spec);
  requireRange(names.length > 0, 'domain table is empty');
  const orders: number[] = [];
  for (const n of names) {
    requireRange(NAME_PATTERN.test(n), `invalid domain name: '${n}'`);
    const o = spec[n];
    requireRange(typeof o === 'number' && Number.isInteger(o) && o >= 0 && o <= MAX_DOMAIN_ORDER, `domain '${n}': order must be an integer in 0..${MAX_DOMAIN_ORDER}, got ${String(o)}`);
    if (orders.includes(o)) throw new KernelError('state', `domain '${n}': order ${o} is already used`);
    orders.push(o);
  }
  const sorted = Object.freeze([...names].sort((a, b) => (spec[a] ?? 0) - (spec[b] ?? 0))) as readonly (keyof T & string)[];
  const copy = Object.freeze({ ...spec });
  return Object.freeze({
    names: sorted,
    orderOf(name: keyof T & string): number {
      const o = Object.hasOwn(copy, name) ? copy[name] : undefined;
      if (o === undefined) throw new KernelError('range', `unknown domain: '${String(name)}'`);
      return o;
    },
    has(name: string): name is keyof T & string {
      return typeof name === 'string' && Object.hasOwn(copy, name);
    },
  });
}

/** The production domains with their SIMULATION §3.3 order classes. */
export const CITY_DOMAINS: DomainTable<DomainName> = defineDomains(DOMAIN_ORDER);
