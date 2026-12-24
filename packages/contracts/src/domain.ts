/**
 * The domain contract (PHASE_0_PLAN §4.7, ARCHITECTURE §6.10). A domain is a `DomainModule`: the
 * host constructs modules in list order (dependencies first), calls `register` on each, seals every
 * registry, then calls `init` (fresh runs) or restores a snapshot (loads). Everything a domain may
 * touch comes through its contexts, scoped to that domain: its own stores (write), other stores
 * (read-only views), its own event, stream, message and command kinds, and the scheduler with its
 * own order class.
 *
 * The types live here, and not in `sim-host` that implements them, because every domain needs them
 * and `sim-host` imports the domains.
 */
import type {
  ArenaOptions,
  ArenaType,
  Arena,
  ClockView,
  Command,
  Duration,
  EventHandle,
  EventKind,
  JsonValue,
  Message,
  PayloadMap,
  ReadonlyDetMap,
  ReadonlyArena,
  ReadonlyTable,
  RecurringHandle,
  Result,
  ScheduledEvent,
  SimTime,
  Table,
  TableOptions,
  TableSchema,
} from '@cityscape/kernel';
import type { LoadedPack, SectionSchemas } from '@cityscape/data';
import type { WorldView } from '@cityscape/world';
import type { SimConfig } from './config.js';
import type { CommandKindSet, EventKindSet, MessageKindSet, StreamIdSet } from './kinds.js';
import type { MicroParticipant } from './micro.js';

/** Problems found by `checkInvariants`; empty when the domain is consistent. */
export type InvariantReport = readonly string[];

/**
 * State a domain keeps outside its tables and arenas (ARCHITECTURE §6.10 "extraChunks", rare). Each
 * chunk is written into snapshots and is part of the state hash, so hidden state cannot escape the
 * determinism checks.
 */
export interface ExtraChunk {
  /** Unique within the domain (`NAME_PATTERN`). */
  readonly name: string;
  /** u16 schema version of the bytes. */
  readonly version: number;
  /** Encodes the state; must be a pure function of it. */
  write(): Uint8Array;
  /** Validates `bytes` (written at `version`) and returns the function that installs them. */
  prepareRestore(bytes: Uint8Array, version: number): Result<() => void, string>;
}

/** The scheduler as a domain sees it: only its own event kinds, and orders below the host's. */
export interface DomainScheduler {
  /** `order` defaults to the domain's order class; it must be in 0..999. */
  schedule(time: SimTime, kind: EventKind, target: number, arg?: number, order?: number): EventHandle;
  cancel(h: EventHandle): boolean;
  reschedule(h: EventHandle, time: SimTime): EventHandle;
  isPending(h: EventHandle): boolean;
  every(period: Duration, phase: Duration, kind: EventKind, target: number, order?: number): RecurringHandle;
  cancelRecurring(h: RecurringHandle): boolean;
}

export interface MessageSender<M extends PayloadMap> {
  send<K extends keyof M & string>(kind: K, payload: M[K]): void;
}

/** Read-only access to every registered store (available once the host has sealed the registry). */
export interface StoreViews {
  table<S extends TableSchema = TableSchema>(name: S['name']): ReadonlyTable<S>;
  arena(name: string): ReadonlyArena;
}

/**
 * A group of ports: plain functions (called without `this`). Declare port types with `type`, not
 * `interface`, so that they are assignable here.
 */
export type PortGroup = Readonly<Record<string, (...args: never[]) => unknown>>;

/**
 * What a domain offers the domains that require it (ARCHITECTURE §6, §7.2; ADR-032).
 *
 * - `read` ports answer questions. They run in a read-only context: they may not call request ports,
 *   write any store (their own included), send messages or touch the scheduler. Read through `view()`.
 * - `request` ports change the owner's state, synchronously and on the owner's behalf. They may be
 *   called only from a handler or `init`, and not back into a domain that is already on the call
 *   chain.
 */
export interface DomainPorts<R extends PortGroup = PortGroup, Q extends PortGroup = PortGroup> {
  readonly read: R;
  readonly request: Q;
}

export interface RegisterContext<D extends string = string> {
  readonly domain: D;
  readonly order: number;
  readonly clock: ClockView;
  readonly config: SimConfig;
  /** `config.domains[domain]`, if present. */
  readonly settings: JsonValue | undefined;
  /** Loaded data packs by id (they match `config.dataPacks`). */
  readonly packs: ReadonlyDetMap<string, LoadedPack<SectionSchemas>>;
  /** The run's immutable world. Throws `KernelError('state')` if the run has none. */
  readonly world: WorldView;
  readonly scheduler: DomainScheduler;
  readonly stores: StoreViews;
  createTable<const S extends TableSchema>(schema: S, opts?: TableOptions): Table<S, D>;
  createArena<T extends ArenaType>(name: string, type: T, opts?: ArenaOptions): Arena<T, D>;
  /** Registers the domain's event kinds and the handler that receives them. */
  events<N extends string>(set: EventKindSet<D, N>, handler: (e: ScheduledEvent) => void): void;
  /** Registers the domain's keyed-RNG streams (ids collide-checked across the run). */
  streams<N extends string>(set: StreamIdSet<D, N>): void;
  /** Registers the message kinds the domain owns and returns its sender. */
  messages<M extends PayloadMap>(set: MessageKindSet<D, M>): MessageSender<M>;
  /** Subscribes to a message kind (any owner). Delivery order is domain construction order. */
  subscribe<M extends PayloadMap, K extends keyof M & string>(kind: K, handler: (m: Message<M, K>) => void): void;
  /** Registers the command kinds the domain handles. Handlers run at step 0 of the `applyAt` instant. */
  commands<C extends Command>(set: CommandKindSet<D, C['k']>, handler: (cmd: C, t: SimTime) => void): void;
  /** Publishes the domain's ports. At most once, in `register()`. */
  exposePorts<R extends PortGroup, Q extends PortGroup>(ports: DomainPorts<R, Q>): void;
  /** The ports of a domain named in this module's `requires`. Take them in `register()`; call them from `init()` on. */
  portsOf<P extends DomainPorts>(domain: string): P;
  /** Registers a micro participant (run in registration order, SIMULATION §3.3 rule 8, D3). */
  micro(p: MicroParticipant): void;
}

export interface InitContext {
  /** The run seed (`config.seed`). */
  readonly seed: number;
  readonly settings: JsonValue | undefined;
}

export interface InvariantContext {
  readonly now: SimTime;
}

export interface DomainModule {
  readonly name: string;
  /** Same-time order class, 0..999 (SIMULATION §3.3). */
  readonly order: number;
  /** Domains whose ports this one may use; they are constructed first (must appear earlier in the list). */
  readonly requires?: readonly string[];
  register(ctx: RegisterContext): void;
  /**
   * Builds the initial state of a fresh run (not called when restoring a snapshot). Audited like a
   * handler: it writes only its own stores, and may call the ports it requires.
   */
  init(ctx: InitContext): void;
  extraChunks?(): readonly ExtraChunk[];
  checkInvariants(ctx: InvariantContext): InvariantReport;
}
