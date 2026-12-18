/**
 * Closed registries of kinds (ARCHITECTURE.md §5 and §7.1, SIMULATION_DESIGN.md §6 and §7.1):
 *
 * | Space | Identity | Used by |
 * | --- | --- | --- |
 * | `event` | name + explicit u16 id | kernel scheduler (`EventKind`), stored in snapshots |
 * | `stream` | name + explicit u32 id | keyed RNG (`StreamId`); "two domains cannot collide" (plan §4.3) |
 * | `message` | name (+ payload type) | kernel `MessageBus` (routes by name) |
 * | `command` | name | kernel `CommandQueue` (closed `kinds` list), command log |
 *
 * Domains declare their kinds with the builders below (`eventKinds`, `streamIds`, `messageKinds`,
 * `commandKinds`) and the host adds every set to one `KindRegistry` at registration, then seals it.
 * Numeric ids are chosen by the owner, never assigned by registration order, so they stay stable
 * when other domains add kinds (they appear in snapshots and seeds). The registry rejects:
 * invalid names or ids, owners not in the domain table, a name or id already registered in the
 * same space, duplicates inside one set, and any registration after `seal()`. A rejected set adds
 * nothing. Listings are sorted (ids ascending; names by owner order, then name), so they do not
 * depend on registration order.
 *
 * This module defines no kinds: each domain owns its own (plan T5.1).
 */
import { DetMap, eventKind, KernelError, requireRange, streamId, type EventKind, type PayloadMap, type StreamId } from '@cityscape/kernel';
import { NAME_PATTERN, type DomainTable } from './domains.js';

export type KindSpace = 'event' | 'stream' | 'message' | 'command';

/** Largest id per numeric space. */
export const MAX_KIND_ID: Readonly<Record<'event' | 'stream', number>> = Object.freeze({ event: 0xffff, stream: 0xffff_ffff });

export interface KindEntry<D extends string = string> {
  readonly space: KindSpace;
  readonly owner: D;
  readonly name: string;
  /** Numeric id for `event` and `stream`; undefined for `message` and `command`. */
  readonly id: number | undefined;
}

interface BaseSet<S extends KindSpace, D extends string> {
  readonly space: S;
  readonly owner: D;
  readonly entries: readonly KindEntry<D>[];
}

/** A domain's event kinds: `ids.<name>` is the kernel `EventKind`. */
export interface EventKindSet<D extends string, N extends string> extends BaseSet<'event', D> {
  readonly ids: { readonly [K in N]: EventKind };
}
/** A domain's random streams: `ids.<name>` is the kernel `StreamId`. */
export interface StreamIdSet<D extends string, N extends string> extends BaseSet<'stream', D> {
  readonly ids: { readonly [K in N]: StreamId };
}
/** A domain's message kinds, carrying their payload types `M` (for `MessageBus<M>`). */
export interface MessageKindSet<D extends string, M extends PayloadMap> extends BaseSet<'message', D> {
  readonly names: readonly (keyof M & string)[];
  /** Type-only: the payload map these kinds belong to. */
  readonly payloads?: M;
}
/** A domain's command kinds (the `k` discriminants it handles). */
export interface CommandKindSet<D extends string, N extends string> extends BaseSet<'command', D> {
  readonly names: readonly N[];
}

export type AnyKindSet<D extends string = string> =
  | EventKindSet<D, string>
  | StreamIdSet<D, string>
  | MessageKindSet<D, PayloadMap>
  | CommandKindSet<D, string>;

function checkName(space: KindSpace, owner: string, name: unknown): string {
  requireRange(typeof name === 'string' && NAME_PATTERN.test(name), `${space} kind of '${owner}': invalid name '${String(name)}'`);
  return name;
}

function numbered<S extends 'event' | 'stream', D extends string>(space: S, owner: D, ids: Readonly<Record<string, number>>): KindEntry<D>[] {
  requireRange(typeof ids === 'object' && ids !== null && !Array.isArray(ids), `${space} kinds of '${owner}' must be an object of name → id`);
  const seen: number[] = [];
  return Object.keys(ids).map((name) => {
    checkName(space, owner, name);
    const id = ids[name];
    requireRange(typeof id === 'number' && Number.isInteger(id) && id >= 0 && id <= MAX_KIND_ID[space], `${space} kind '${name}' of '${owner}': id must be an integer in 0..${MAX_KIND_ID[space]}, got ${String(id)}`);
    if (seen.includes(id)) throw new KernelError('state', `${space} kinds of '${owner}': id ${id} is declared twice`);
    seen.push(id);
    return Object.freeze({ space, owner, name, id });
  });
}

function named<D extends string>(space: 'message' | 'command', owner: D, names: readonly string[]): KindEntry<D>[] {
  requireRange(Array.isArray(names), `${space} kinds of '${owner}' must be an array of names`);
  const seen: string[] = [];
  return names.map((n) => {
    const name = checkName(space, owner, n);
    if (seen.includes(name)) throw new KernelError('state', `${space} kinds of '${owner}': '${name}' is declared twice`);
    seen.push(name);
    return Object.freeze({ space, owner, name, id: undefined });
  });
}

function checkOwner(owner: unknown): void {
  requireRange(typeof owner === 'string' && NAME_PATTERN.test(owner), `invalid owner domain: '${String(owner)}'`);
}

/** `eventKinds('toy', { act: 1, tickle: 2 })`: event kinds with explicit u16 ids. */
export function eventKinds<const D extends string, const T extends Readonly<Record<string, number>>>(owner: D, ids: T): EventKindSet<D, keyof T & string> {
  checkOwner(owner);
  const entries = numbered('event', owner, ids);
  const out: Record<string, EventKind> = {};
  for (const e of entries) out[e.name] = eventKind(e.id ?? 0);
  return Object.freeze({ space: 'event', owner, entries: Object.freeze(entries), ids: Object.freeze(out) as { readonly [K in keyof T & string]: EventKind } });
}

/** `streamIds('toy', { act: 7 })`: keyed-RNG streams with explicit u32 ids. */
export function streamIds<const D extends string, const T extends Readonly<Record<string, number>>>(owner: D, ids: T): StreamIdSet<D, keyof T & string> {
  checkOwner(owner);
  const entries = numbered('stream', owner, ids);
  const out: Record<string, StreamId> = {};
  for (const e of entries) out[e.name] = streamId(e.id ?? 0);
  return Object.freeze({ space: 'stream', owner, entries: Object.freeze(entries), ids: Object.freeze(out) as { readonly [K in keyof T & string]: StreamId } });
}

/**
 * `messageKinds<ToyMessages>()('toy', ['ping'])`: the payload map is given as a type argument, so
 * only its keys are accepted as names (a compile error otherwise).
 */
export function messageKinds<M extends PayloadMap>() {
  return <const D extends string>(owner: D, names: readonly (keyof M & string)[]): MessageKindSet<D, M> => {
    checkOwner(owner);
    const entries = named('message', owner, names);
    return Object.freeze({ space: 'message', owner, entries: Object.freeze(entries), names: Object.freeze([...names]) });
  };
}

/** `commandKinds('toy', ['poke'])`. */
export function commandKinds<const D extends string, const N extends string>(owner: D, names: readonly N[]): CommandKindSet<D, N> {
  checkOwner(owner);
  const entries = named('command', owner, names);
  return Object.freeze({ space: 'command', owner, entries: Object.freeze(entries), names: Object.freeze([...names]) });
}

/** The closed registry of every kind in a run. See the module comment for the rules. */
export class KindRegistry<D extends string> {
  readonly domains: DomainTable<D>;
  readonly #byName = new DetMap<string, KindEntry<D>>();
  readonly #byId = new DetMap<string, KindEntry<D>>();
  #sealed = false;

  constructor(domains: DomainTable<D>) {
    this.domains = domains;
  }

  get sealed(): boolean {
    return this.#sealed;
  }

  /**
   * Adds every kind of `set`, or none of them. Every entry is re-validated (name, id range, duplicate
   * names and ids inside the set and against the registry), so a hand-built set gets the same checks
   * as one from the builders.
   */
  add<O extends D>(set: AnyKindSet<O>): this {
    if (this.#sealed) throw new KernelError('state', 'kind registry is sealed');
    requireRange(typeof set === 'object' && set !== null && Array.isArray(set.entries), 'not a kind set');
    if (!this.domains.has(set.owner)) throw new KernelError('range', `${set.space} kinds: unknown owner domain '${String(set.owner)}'`);
    const pending: KindEntry<D>[] = [];
    for (const e of set.entries) {
      // The registry is the trust boundary: sets are plain objects and may not come from the builders.
      requireRange(typeof e === 'object' && e !== null, 'kind set entries must be objects');
      if (e.space !== set.space || e.owner !== set.owner) throw new KernelError('range', 'kind set entries do not match the set');
      checkName(e.space, e.owner, e.name);
      const space: KindSpace = e.space;
      if (space === 'event' || space === 'stream') {
        const max = MAX_KIND_ID[space];
        requireRange(typeof e.id === 'number' && Number.isInteger(e.id) && e.id >= 0 && e.id <= max, `${space} kind '${e.name}' of '${e.owner}': id must be an integer in 0..${max}, got ${String(e.id)}`);
        if (pending.some((p) => p.id === e.id)) throw new KernelError('state', `${e.space} id ${e.id} ('${e.owner}.${e.name}') is declared twice in the set`);
      } else {
        requireRange(space === 'message' || space === 'command', `unknown kind space '${String(space)}'`);
        requireRange(e.id === undefined, `${e.space} kind '${e.name}' must not have an id`);
      }
      const nameKey = `${e.space}:${e.name}`;
      const prev = this.#byName.get(nameKey);
      if (prev !== undefined || pending.some((p) => p.name === e.name)) {
        throw new KernelError('state', `${e.space} kind '${e.name}' of '${e.owner}' is already registered${prev === undefined ? '' : ` by '${prev.owner}'`}`);
      }
      if (e.id !== undefined) {
        const clash = this.#byId.get(`${e.space}:${e.id}`);
        if (clash !== undefined) throw new KernelError('state', `${e.space} id ${e.id} ('${e.owner}.${e.name}') is already used by '${clash.owner}.${clash.name}'`);
      }
      pending.push(e);
    }
    for (const e of pending) {
      this.#byName.set(`${e.space}:${e.name}`, e);
      if (e.id !== undefined) this.#byId.set(`${e.space}:${e.id}`, e);
    }
    return this;
  }

  /** Closes the registry. Idempotent. */
  seal(): void {
    this.#sealed = true;
  }

  /** Entry of `name` in `space`, or undefined. */
  get(space: KindSpace, name: string): KindEntry<D> | undefined {
    return this.#byName.get(`${space}:${name}`);
  }

  /** Entry with numeric `id` in `space` (`event` or `stream`), or undefined. */
  byId(space: 'event' | 'stream', id: number): KindEntry<D> | undefined {
    return this.#byId.get(`${space}:${id}`);
  }

  /** Owner of an event kind id: how the host routes a scheduled event to its domain. */
  ownerOfEvent(id: number): D | undefined {
    return this.byId('event', id)?.owner;
  }

  /**
   * Every entry of `space`, sorted: numeric spaces by id; named spaces by the owner's order class,
   * then name. Independent of registration order.
   */
  list(space: KindSpace): readonly KindEntry<D>[] {
    const out: KindEntry<D>[] = [];
    for (const e of this.#byName.values()) if (e.space === space) out.push(e);
    if (space === 'event' || space === 'stream') out.sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
    else {
      out.sort((a, b) => {
        const o = this.domains.orderOf(a.owner) - this.domains.orderOf(b.owner);
        return o !== 0 ? o : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });
    }
    return Object.freeze(out);
  }

  /** Command kind names (sorted as `list`): the `kinds` list of the kernel `CommandQueue`. */
  commandNames(): readonly string[] {
    return Object.freeze(this.list('command').map((e) => e.name));
  }
}
