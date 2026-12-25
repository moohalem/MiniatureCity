/**
 * The simulation core of `sim-host` (ARCHITECTURE §6.10, SIMULATION §3.3, PHASE_0_PLAN §4.7, T6.1).
 *
 * A `Simulation` composes domains (`DomainModule`s) around one set of kernel objects: a `SimClock`,
 * a `StoreRegistry`, a DES scheduler, a message bus, a command queue and log, a contracts
 * `KindRegistry` and an `OwnershipAudit`. It owns the advance loop, the micro participants, the
 * housekeeping minute hash (D4), invariant sampling, the state hash and save/load. It never reads
 * wall time: pacing lives in `pacing.ts` and the adapters (`node-host.ts`).
 *
 * Construction order: the world is built from the data packs, if the run has any for it (world.ts). Then
 * modules are constructed in list order (a module's `requires` must appear
 * earlier). Each module's `register` runs, then the host seals the store registry and the kind
 * registry, applies message subscriptions in construction order (delivery order, ARCH §7.1), seals
 * the bus and builds the command queue from the registered command kinds. A fresh run then starts
 * the housekeeping series and calls every `init` in list order, audited like a handler; a restore
 * installs a snapshot.
 *
 * Ports (ADR-032): `exposePorts` wraps a domain's functions once. Read ports run read-only, request
 * ports in the owner's scope; domains reach them only through `portsOf`.
 */
import {
  canonicalJson,
  CommandLog,
  CommandQueue,
  createScheduler,
  createSnapshotWriter,
  DetMap,
  eventKind,
  f64leBytes,
  hashState,
  hashStoreSegments,
  KernelError,
  LogRing,
  MessageBus,
  MINUTE,
  nextGrid,
  OwnershipAudit,
  ReadOnlyViolation,
  readSnapshot,
  requireRange,
  restoreKernelState,
  SimClock,
  storeChunkId,
  writeKernelChunks,
  StoreRegistry,
  err,
  ok,
  xxhash32,
  xxhash32Words,
  type AuditMode,
  type ChunkCodec,
  type ChunkId,
  type ClockView,
  type Command,
  type DesScheduler,
  type Duration,
  type EventKind,
  type HashContributor,
  type JsonValue,
  type KernelTargets,
  type Message,
  type PayloadMap,
  type ReadOptions,
  type Result,
  type ScheduledEvent,
  type SimTime,
  type SnapshotError,
  type SnapshotMigrations,
  type StampedCommand,
  type StateHash,
  type ReadonlyDetMap,
} from '@cityscape/kernel';
import {
  CORE_PACK_ID,
  defineDomains,
  HOUSEKEEPING_ORDER,
  KindRegistry,
  MAX_DOMAIN_ORDER,
  NAME_PATTERN,
  type DomainModule,
  type DomainPorts,
  type DomainScheduler,
  type DomainTable,
  type ExtraChunk,
  type InvariantReport,
  type MicroParticipant,
  type PortGroup,
  type RegisterContext,
  type StoreViews,
} from '@cityscape/contracts';
import type { LoadedPack, SectionSchemas } from '@cityscape/data';
import type { WorldView } from '@cityscape/world';
import { HOST_COMMAND_KINDS } from '@cityscape/protocol';
import { packRefs, simConfigText, validateSimConfig, type SimConfig } from './config.js';
import { buildWorld, holidaysOf } from './world.js';

/** Same-time passes per loop iteration before the rest of the instant continues (SIMULATION §3.3). */
export const MAX_SAME_TIME_PASSES = 8;
/** Runaway guard: same-time passes in one instant before the host halts with `KernelError('overflow')`. */
export const MAX_PASSES_PER_INSTANT = 100_000;
/** The host's housekeeping event kind (order `HOUSEKEEPING_ORDER`); reserved, domains may not use it. */
export const HOUSEKEEPING_EVENT: EventKind = eventKind(0xffff);
/** Store ids from here up are reserved for domain extra chunks (`(domainId + 1) << 16 | 0xff00 + i`). */
export const EXTRA_CHUNK_BASE = 0xff00;

/** Wall-time budget of one `advanceTo` call; checked between instants only. */
export interface WallBudget {
  left(): boolean;
}
export const UNLIMITED: WallBudget = Object.freeze({ left: () => true });

/** The minute hash (SIMULATION §7.4): taken after the housekeeping instant completes (D4). */
export interface MinuteRecord {
  readonly time: SimTime;
  readonly hash: number;
  readonly perDomain: ReadonlyDetMap<string, number>;
}

export type InvariantMode = 'off' | { readonly everyMinutes: number; readonly onViolation: 'throw' | 'count' };

export interface SimulationOptions {
  /** Ownership audit around every dispatch (D7). Default `'off'` (release); tests use `'always'`. */
  readonly audit?: AuditMode;
  /** Far-queue bucket width (kernel scheduler option); must match when restoring. */
  readonly farBucket?: number;
  /** Invariant sampling on housekeeping instants. Default `'off'`. */
  readonly invariants?: InvariantMode;
  /** Called with every minute hash. */
  readonly onMinute?: (r: MinuteRecord) => void;
  /** Make every grid instant an instant even when no participant is active (SD-9 tests). */
  readonly forceGrid?: boolean;
  /** Loaded data packs; must match `config.dataPacks` exactly (id, version, hash). */
  readonly packs?: readonly LoadedPack<SectionSchemas>[];
  /** A command log to replay: its commands are queued at construction (fresh runs only). */
  readonly replay?: CommandLog;
  /** Capacity of the host log ring. Default 1024. */
  readonly logCapacity?: number;
}

export interface RestoreSimulationOptions extends Omit<SimulationOptions, 'replay'>, ReadOptions {
  readonly migrations?: SnapshotMigrations;
}

export interface SaveOptions {
  readonly codec?: ChunkCodec;
  /** Also write the command log (`cmdlog` chunk), so a load continues one continuous log. */
  readonly includeLog?: boolean;
}

export interface AdvanceResult {
  readonly now: SimTime;
  /** Instants processed by this call. */
  readonly instants: number;
  /** `now === target` (false when the budget ran out first). */
  readonly reachedTarget: boolean;
}

/** Counters since construction (restore resets them; `microSteps` comes from the clock). */
export interface SimTelemetry {
  readonly now: SimTime;
  readonly instants: number;
  readonly events: number;
  readonly messages: number;
  readonly microSteps: number;
  readonly commandsApplied: number;
  readonly sameTimeOverflows: number;
  readonly minutes: number;
  readonly invariantViolations: number;
  readonly auditedCalls: number;
}

/** One store's hashes (diagnostics, `tools/determinism-diff`). */
export interface StoreHashDetail {
  readonly domain: string;
  readonly store: string;
  readonly kind: 'table' | 'arena';
  /** xxHash32 over the segment hashes (a summary for quick comparison). */
  readonly hash: number;
  /** Segment name → hash: data columns, then structural `$` segments, in `segmentNames` order. */
  readonly segments: readonly { readonly name: string; readonly hash: number }[];
}

/**
 * The state hash broken down to stores and their columns (SIMULATION §7.4). `global` and
 * `perDomain` equal `stateHash()`; `contributors` are the host contributors in hash order.
 */
export interface HashDetail {
  readonly time: SimTime;
  readonly global: number;
  readonly domains: readonly { readonly name: string; readonly hash: number }[];
  readonly contributors: readonly { readonly name: string; readonly hash: number }[];
  readonly stores: readonly StoreHashDetail[];
}

export interface InvariantViolation {
  readonly domain: string;
  readonly message: string;
}

/** Thrown by invariant sampling in `'throw'` mode (debug/test, ARCHITECTURE §11). */
export class InvariantError extends Error {
  readonly time: SimTime;
  readonly violations: readonly InvariantViolation[];
  constructor(time: SimTime, violations: readonly InvariantViolation[]) {
    super(`invariants violated at ${time}: ${violations.map((v) => `${v.domain}: ${v.message}`).join('; ')}`);
    this.name = 'InvariantError';
    this.time = time;
    this.violations = violations;
  }
}

interface Handler<F> {
  readonly domain: string;
  readonly fn: F;
}
interface Extra {
  readonly domain: string;
  readonly id: ChunkId;
  readonly chunk: ExtraChunk;
}

const HOST_KINDS: readonly string[] = HOST_COMMAND_KINDS;

export class Simulation {
  readonly config: SimConfig;
  readonly domains: DomainTable<string>;
  readonly kinds: KindRegistry<string>;
  readonly log: LogRing;
  /** The run's world; `undefined` without the `core` data pack. */
  readonly world: WorldView | undefined;
  readonly #clock: SimClock;
  readonly #registry: StoreRegistry;
  readonly #scheduler: DesScheduler;
  readonly #bus: MessageBus<PayloadMap>;
  readonly #commands: CommandQueue<Command>;
  readonly #commandLog = new CommandLog<Command>();
  readonly #audit: OwnershipAudit;
  readonly #modules: readonly DomainModule[];
  readonly #eventHandlers = new DetMap<number, Handler<(e: ScheduledEvent) => void>>();
  readonly #commandHandlers = new DetMap<string, Handler<(cmd: Command, t: SimTime) => void>>();
  readonly #micro: Handler<MicroParticipant>[] = [];
  readonly #ports = new DetMap<string, DomainPorts>();
  readonly #extras: Extra[] = [];
  readonly #contributors: HashContributor[];
  readonly #opts: SimulationOptions;
  readonly #forceGrid: boolean;
  #built = false;
  #advancing = false;
  #minuteDue = false;
  #passesThisInstant = 0;
  #tm = { instants: 0, events: 0, messages: 0, commandsApplied: 0, sameTimeOverflows: 0, minutes: 0, invariantViolations: 0 };

  private constructor(config: SimConfig, modules: readonly DomainModule[], opts: SimulationOptions, fresh: boolean) {
    const checked = validateSimConfig(config);
    if (!checked.ok) throw new KernelError('range', `invalid SimConfig: ${checked.error}`);
    this.config = checked.value;
    this.#opts = opts;
    this.#forceGrid = opts.forceGrid === true;
    this.#modules = Object.freeze([...modules]);
    this.domains = composeDomains(this.#modules);
    checkPacks(this.config, opts.packs ?? []);
    this.world = buildWorld(this.config, opts.packs ?? []);
    this.log = new LogRing({ capacity: opts.logCapacity ?? 1024 });
    this.#clock = new SimClock(0 as SimTime, this.config.startDayOfWeek, holidaysOf(opts.packs ?? []));
    this.#registry = new StoreRegistry();
    this.#scheduler = createScheduler(this.#clock, opts.farBucket === undefined ? {} : { farBucket: opts.farBucket });
    this.#bus = new MessageBus<PayloadMap>(this.#clock);
    this.kinds = new KindRegistry(this.domains);

    const subscriptions: { domain: string; kind: string; fn: (m: Message<PayloadMap>) => void }[] = [];
    const packs = packMap(opts.packs ?? []);
    for (const mod of this.#modules) mod.register(this.#registerContext(mod, subscriptions, packs));
    this.#registry.seal();
    this.kinds.seal();
    for (const s of subscriptions) {
      const fn = s.fn;
      const domain = s.domain;
      this.#bus.subscribe(s.kind, domain, (m) => this.#audit.run(domain, () => fn(m)));
    }
    this.#bus.seal();
    this.#commands = new CommandQueue<Command>({ kinds: this.kinds.commandNames(), log: this.#commandLog });
    this.#audit = new OwnershipAudit(this.#registry, opts.audit ?? 'off');
    this.#collectExtras();
    const clock = this.#clock;
    this.#contributors = [
      { name: 'scheduler', hash: () => this.#scheduler.hash() },
      { name: 'bus', hash: () => this.#bus.hash() },
      { name: 'commands', hash: () => this.#commands.hash() },
      // The clock contributes `now` only: `microSteps` is telemetry, not state (SIMULATION §2.1),
      // and SD-9 requires forced-grid and event-jump runs to hash equal (plan §9.5 H4).
      { name: 'clock', hash: () => xxhash32(f64leBytes([clock.now])) },
      ...this.#extras.map((x) => ({ name: `${x.domain}.${x.chunk.name}`, hash: () => xxhash32(x.chunk.write()) })),
    ];
    this.#built = true;
    if (!fresh) return;
    this.#scheduler.every(MINUTE as Duration, 0 as Duration, HOUSEKEEPING_EVENT, 0, HOUSEKEEPING_ORDER);
    for (const mod of this.#modules) {
      this.#audit.run(mod.name, () => mod.init({ seed: this.config.seed, settings: this.config.domains[mod.name] }));
    }
    if (opts.replay !== undefined) {
      for (const c of opts.replay.entries()) {
        this.#commands.enqueue(c);
        this.#commandLog.append(c);
      }
    }
  }

  /** Builds and initialises a fresh run. Throws `KernelError` for invalid modules, config or packs. */
  static create(config: SimConfig, modules: readonly DomainModule[], opts: SimulationOptions = {}): Simulation {
    return new Simulation(config, modules, opts, true);
  }

  /**
   * Restores a snapshot into a freshly built simulation (SIMULATION §8; between instants only).
   * Never throws for a bad file: returns `SnapshotError`. The snapshot must have been taken with the
   * same `SimConfig` (canonical text), data packs and world (`incompatible` otherwise). On success the run
   * continues exactly as the saved one would have, including handles and minute hashes.
   */
  static async restore(bytes: Uint8Array, config: SimConfig, modules: readonly DomainModule[], opts: RestoreSimulationOptions = {}): Promise<Result<Simulation, SnapshotError>> {
    const sim = new Simulation(config, modules, opts, false);
    const read = await readSnapshot(bytes, opts);
    if (!read.ok) return read;
    const reader = read.value;
    const h = reader.header;
    const savedConfig = h.config as Partial<SimConfig> | null;
    const saved = savedConfig?.city?.generator;
    const current = sim.config.city?.generator;
    if (saved !== undefined && current !== undefined && saved !== current) {
      return err({ code: 'incompatible', message: `the city of the snapshot was made by version ${saved} of the generator, and this build has version ${current}` });
    }
    // The data of the city changes together with the way people live, so there is no way to go on.
    for (const now of sim.config.dataPacks) {
      const then = Array.isArray(savedConfig?.dataPacks) ? savedConfig.dataPacks.find((p) => p?.id === now.id) : undefined;
      if (then !== undefined && then.version !== now.version) {
        return err({ code: 'incompatible', message: `the snapshot was made with version ${then.version} of the '${now.id}' data pack, and this build has version ${now.version}: people live by other rules now, so older runs cannot go on` });
      }
    }
    if (canonicalJson(h.config) !== simConfigText(sim.config)) return err({ code: 'incompatible', message: 'the snapshot was taken with a different SimConfig' });
    if (canonicalJson(h.dataPacks as unknown as JsonValue) !== canonicalJson(packRefs(sim.config) as unknown as JsonValue)) {
      return err({ code: 'incompatible', message: 'the snapshot was taken with different data packs' });
    }
    if (h.worldHash !== sim.#worldHash()) return err({ code: 'incompatible', message: 'the snapshot was taken with a different world' });
    const kernel = restoreKernelState(reader, sim.#targets(), {
      otherChunks: sim.#extras.map((x) => x.id),
      ...(opts.migrations === undefined ? {} : { migrations: opts.migrations }),
    });
    if (!kernel.ok) return kernel;
    const installs: (() => void)[] = [];
    for (const x of sim.#extras) {
      const c = reader.chunk(x.id);
      if (c === undefined) return err({ code: 'incompatible', message: `snapshot has no extra chunk ${x.domain}.${x.chunk.name}`, chunk: x.id });
      if (c.schemaVersion !== x.chunk.version) {
        return err({ code: 'incompatible', message: `extra chunk ${x.domain}.${x.chunk.name}: version ${c.schemaVersion}, this build reads ${x.chunk.version}`, chunk: x.id });
      }
      const prepared = x.chunk.prepareRestore(c.bytes, c.schemaVersion);
      if (!prepared.ok) return err({ code: 'malformed', message: `extra chunk ${x.domain}.${x.chunk.name}: ${prepared.error}`, chunk: x.id });
      installs.push(prepared.value);
    }
    for (const install of installs) install();
    if (kernel.value.commandLog !== undefined) for (const c of kernel.value.commandLog.entries()) sim.#commandLog.append(c);
    if (sim.stateHash().global !== h.stateHash) return err({ code: 'hash-mismatch', message: 'state hash after restore differs from the snapshot header' });
    return ok(sim);
  }

  get clock(): ClockView {
    return this.#clock;
  }
  get now(): SimTime {
    return this.#clock.now;
  }
  /** The command log of this run (since its start; continued across loads that include the log). */
  get commandLog(): CommandLog<Command> {
    return this.#commandLog;
  }
  /** The run's closed list of domain command kinds. */
  get commandKinds(): readonly string[] {
    return this.#commands.kinds;
  }
  /** Read-only views of every store. */
  get stores(): StoreViews {
    return this.#registry;
  }
  get pendingEvents(): number {
    return this.#scheduler.size;
  }
  /** `applyAt` of the next queued command, or +Infinity. */
  nextCommandTime(): SimTime | number {
    return this.#commands.nextDueTime();
  }

  telemetry(): SimTelemetry {
    return Object.freeze({ now: this.#clock.now, microSteps: this.#clock.microSteps, auditedCalls: this.#audit.audited, ...this.#tm });
  }

  /** The state hash (SIMULATION §7.4): stores + scheduler, bus, command cursor, clock, extra chunks. */
  stateHash(): StateHash {
    return hashState(this.#registry, this.#contributors);
  }

  /**
   * The state hash with per-domain, per-contributor, per-store and per-column hashes, for
   * divergence diagnosis. Read-only; may also be called from `onMinute`. Costs about one extra
   * `stateHash()`.
   */
  hashDetail(): HashDetail {
    const h = this.stateHash();
    const domainNames = this.#registry.domains();
    const seg: number[] = [];
    const stores = this.#registry.stores().map((s): StoreHashDetail => {
      hashStoreSegments(s.store, seg);
      const names = s.store.segmentNames;
      return Object.freeze({
        domain: domainNames[s.domainId] ?? '?',
        store: s.store.name,
        kind: s.kind,
        hash: xxhash32Words(Uint32Array.from(seg)),
        segments: Object.freeze(seg.map((hash, i) => Object.freeze({ name: names[i] ?? `#${i}`, hash }))),
      });
    });
    return Object.freeze({
      time: this.#clock.now,
      global: h.global,
      domains: Object.freeze([...h.perDomain.entries()].map(([name, hash]) => Object.freeze({ name, hash }))),
      contributors: Object.freeze(this.#contributors.map((c) => Object.freeze({ name: c.name, hash: c.hash() >>> 0 }))),
      stores: Object.freeze(stores),
    });
  }

  /**
   * Submits a domain command received now (between instants). It is stamped `applyAt = now + 1`
   * (D1), logged and applied first in that instant. Throws `KernelError('range')` for an invalid or
   * unknown command; validate client input with `protocol.validateCommand` first.
   */
  submit(cmd: Command): StampedCommand<Command> {
    this.#requireBetweenInstants('submit');
    return this.#commands.submit(cmd, this.#clock.now);
  }

  /**
   * Advances game time to `target` (SIMULATION §3.3). Stops early, between instants, when `budget`
   * runs out. An instant cut short by `MAX_SAME_TIME_PASSES` is always completed first.
   */
  advanceTo(target: SimTime, budget: WallBudget = UNLIMITED): AdvanceResult {
    requireRange(Number.isSafeInteger(target) && target >= 0, `target must be a non-negative safe integer: ${target}`);
    if (target < this.#clock.now) throw new KernelError('range', `target ${target} is before now ${this.#clock.now}`);
    if (this.#advancing) throw new KernelError('state', 'advanceTo is not reentrant');
    this.#advancing = true;
    let instants = 0;
    try {
      while (this.#scheduler.peekTime() === this.#clock.now || (this.#clock.now < target && budget.left())) {
        this.#instant(target);
        instants += 1;
      }
    } finally {
      this.#advancing = false;
    }
    return { now: this.#clock.now, instants, reachedTarget: this.#clock.now >= target };
  }

  /** Checks every domain's invariants now (between instants). */
  checkInvariants(): readonly InvariantViolation[] {
    this.#requireBetweenInstants('checkInvariants');
    const out: InvariantViolation[] = [];
    if (this.#bus.pending !== 0) out.push({ domain: 'host', message: `${this.#bus.pending} messages pending between instants` });
    if (this.#commands.nextDueTime() <= this.#clock.now) out.push({ domain: 'host', message: 'a command is overdue' });
    for (const mod of this.#modules) {
      const report: InvariantReport = mod.checkInvariants({ now: this.#clock.now });
      for (const message of report) out.push({ domain: mod.name, message });
    }
    return out;
  }

  /** Captures a snapshot between instants (SIMULATION §8). Capturing changes no state. */
  async save(opts: SaveOptions = {}): Promise<Uint8Array> {
    this.#requireBetweenInstants('save');
    const w = createSnapshotWriter();
    w.header({
      config: this.config as unknown as JsonValue,
      dataPacks: packRefs(this.config),
      worldHash: this.#worldHash(),
      seed: this.config.seed,
      stateHash: this.stateHash().global,
      now: this.#clock.now,
      microSteps: this.#clock.microSteps,
    });
    writeKernelChunks(w, this.#targets(), opts.includeLog === true ? { commandLog: this.#commandLog } : {});
    for (const x of this.#extras) w.chunk(x.id, x.chunk.version, x.chunk.write());
    return w.finish(opts.codec ?? 'none');
  }

  /** The snapshot header's `worldHash`: 0 for a run without a world. */
  #worldHash(): number {
    return this.world?.hash ?? 0;
  }

  // -------------------------------------------------------------------------------------------
  // The advance loop

  #instant(target: SimTime): void {
    const now = this.#clock.now;
    const tEvent = this.#scheduler.peekTime();
    const microActive = this.#anyMicroActive();
    const tMicro = microActive || this.#forceGrid ? nextGrid(now) : Infinity;
    const tCmd = this.#commands.nextDueTime();
    // tEvent === now only when the previous iteration stopped a same-time cascade (§3.3): continue it.
    const t = Math.min(tEvent, tMicro, tCmd, target) as SimTime;
    if (t !== now) this.#passesThisInstant = 0;
    this.#clock.advanceTo(t);
    this.#tm.instants += 1;

    // 0 · commands due at t
    for (const c of this.#commands.takeDue(t)) {
      const h = this.#commandHandlers.get(c.cmd.k);
      if (h === undefined) throw new KernelError('state', `no handler for command '${c.cmd.k}'`);
      this.#audit.run(h.domain, () => h.fn(c.cmd, t));
      this.#tm.commandsApplied += 1;
    }
    // 1 · micro step (only on grid instants while something is active)
    if (t === tMicro && microActive) {
      for (const m of this.#micro) this.#audit.run(m.domain, () => m.fn.step(t));
      for (const m of this.#micro) this.#audit.run(m.domain, () => m.fn.resolveBoundaries(t));
      this.#clock.countMicroStep();
    }
    // 2 · discrete events at exactly t, in same-time passes
    if (t === tEvent) {
      for (let pass = 0; this.#scheduler.peekTime() === t && pass < MAX_SAME_TIME_PASSES; pass++) {
        this.#passesThisInstant += 1;
        if (this.#passesThisInstant > MAX_PASSES_PER_INSTANT) {
          throw new KernelError('overflow', `more than ${MAX_PASSES_PER_INSTANT} same-time passes at ${t} (runaway cascade?)`);
        }
        this.#tm.events += this.#scheduler.drainAt(t, this.#dispatch);
        this.#tm.messages += this.#bus.flush(t);
      }
      if (this.#scheduler.peekTime() === t) {
        this.#tm.sameTimeOverflows += 1;
        this.log.write('domain', t, 'host.sameTimeOverflow', -1, { passes: this.#passesThisInstant });
      }
    }
    // 3 · messages (always per instant)
    this.#tm.messages += this.#bus.flush(t);
    // 4 · impositions and 5 · fidelity changes: no-op hooks in Phase 0 (plan §1, §4.7).
    // Housekeeping after the whole instant (D4), so the hash covers same-time events scheduled late.
    if (this.#minuteDue && this.#scheduler.peekTime() !== t) {
      this.#minuteDue = false;
      this.#housekeeping(t);
    }
  }

  readonly #dispatch = (e: ScheduledEvent): void => {
    if (e.kind === HOUSEKEEPING_EVENT) {
      this.#minuteDue = true;
      return;
    }
    const h = this.#eventHandlers.get(e.kind);
    if (h === undefined) throw new KernelError('state', `no handler for event kind ${e.kind}`);
    this.#audit.run(h.domain, () => h.fn(e));
  };

  #anyMicroActive(): boolean {
    for (const m of this.#micro) if (m.fn.active()) return true;
    return false;
  }

  #housekeeping(t: SimTime): void {
    this.#tm.minutes += 1;
    const onMinute = this.#opts.onMinute;
    if (onMinute !== undefined) {
      const h = this.stateHash();
      onMinute({ time: t, hash: h.global, perDomain: h.perDomain });
    }
    const inv = this.#opts.invariants ?? 'off';
    if (inv !== 'off' && this.#tm.minutes % inv.everyMinutes === 0) {
      const violations = this.#checkInvariantsAt();
      if (violations.length > 0) {
        this.#tm.invariantViolations += violations.length;
        for (const v of violations) this.log.write('domain', t, 'host.invariant', -1, { domain: v.domain, message: v.message.slice(0, 200) });
        if (inv.onViolation === 'throw') throw new InvariantError(t, violations);
      }
    }
  }

  #checkInvariantsAt(): readonly InvariantViolation[] {
    const was = this.#advancing;
    this.#advancing = false;
    try {
      return this.checkInvariants();
    } finally {
      this.#advancing = was;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Composition

  #registerContext(mod: DomainModule, subscriptions: { domain: string; kind: string; fn: (m: Message<PayloadMap>) => void }[], packs: ReadonlyDetMap<string, LoadedPack<SectionSchemas>>): RegisterContext {
    const domain = mod.name;
    const order = mod.order;
    const token = this.#registry.registerDomain(domain, order);
    const requireRegistering = (what: string): void => {
      if (this.#built) throw new KernelError('state', `${domain}: ${what} is only allowed in register()`);
    };
    const checkKind = (kind: EventKind): void => {
      if (this.kinds.ownerOfEvent(kind) !== domain) throw new KernelError('state', `${domain}: event kind ${kind} is not one of its kinds`);
    };
    const checkOrder = (o: number): void => {
      requireRange(Number.isInteger(o) && o >= 0 && o <= MAX_DOMAIN_ORDER, `${domain}: event order must be an integer in 0..${MAX_DOMAIN_ORDER}, got ${o}`);
    };
    const requireBuilt = (): void => {
      if (!this.#built) throw new KernelError('state', `${domain}: the scheduler can be used from init() on, not in register()`);
    };
    const requireWritable = (operation: string, target: string): void => {
      if (this.#registry.readOnly) throw new ReadOnlyViolation(operation, target);
    };
    const { world } = this;
    const s = this.#scheduler;
    const scheduler: DomainScheduler = Object.freeze({
      schedule: (time: SimTime, kind: EventKind, target: number, arg = 0, o = order) => {
        requireBuilt();
        requireWritable('schedule', 'scheduler');
        checkKind(kind);
        checkOrder(o);
        return s.schedule(time, kind, target, arg, o);
      },
      cancel: (h) => {
        requireWritable('cancel', 'scheduler');
        return s.cancel(h);
      },
      reschedule: (h, time) => {
        requireWritable('reschedule', 'scheduler');
        return s.reschedule(h, time);
      },
      isPending: (h) => s.isPending(h),
      every: (period: Duration, phase: Duration, kind: EventKind, target: number, o = order) => {
        requireBuilt();
        requireWritable('every', 'scheduler');
        checkKind(kind);
        checkOrder(o);
        return s.every(period, phase, kind, target, o);
      },
      cancelRecurring: (h) => {
        requireWritable('cancelRecurring', 'scheduler');
        return s.cancelRecurring(h);
      },
    } satisfies DomainScheduler);
    const ctx: RegisterContext = {
      domain,
      order,
      clock: this.#clock,
      config: this.config,
      settings: this.config.domains[domain],
      packs,
      get world() {
        if (world === undefined) throw new KernelError('state', `${domain}: this run has no world (no '${CORE_PACK_ID}' data pack)`);
        return world;
      },
      scheduler,
      stores: Object.freeze({ table: (n: string) => this.#registry.table(n), arena: (n: string) => this.#registry.arena(n) }) as StoreViews,
      createTable: (schema, opts) => {
        requireRegistering('createTable');
        return this.#registry.createTable(token, schema, opts);
      },
      createArena: (name, type, opts) => {
        requireRegistering('createArena');
        return this.#registry.createArena(token, name, type, opts);
      },
      events: (set, handler) => {
        requireRegistering('events');
        for (const e of set.entries) {
          if (e.id === HOUSEKEEPING_EVENT) throw new KernelError('state', `${domain}: event id ${HOUSEKEEPING_EVENT} is reserved for the host's housekeeping`);
        }
        this.kinds.add(set);
        for (const e of set.entries) this.#eventHandlers.set(e.id as number, { domain, fn: handler });
      },
      streams: (set) => {
        requireRegistering('streams');
        this.kinds.add(set);
      },
      messages: <M extends PayloadMap>(set: Parameters<RegisterContext['messages']>[0]) => {
        requireRegistering('messages');
        this.kinds.add(set);
        for (const name of set.names) this.#bus.register(name, domain);
        const bus = this.#bus as unknown as MessageBus<M>;
        return Object.freeze({
          send: <K extends keyof M & string>(kind: K, payload: M[K]) => {
            requireWritable('send', kind);
            bus.send(kind, payload);
          },
        });
      },
      subscribe: (kind, handler) => {
        requireRegistering('subscribe');
        subscriptions.push({ domain, kind, fn: handler as unknown as (m: Message<PayloadMap>) => void });
      },
      commands: (set, handler) => {
        requireRegistering('commands');
        for (const n of set.names) if (HOST_KINDS.includes(n)) throw new KernelError('state', `${domain}: command kind '${n}' is reserved for the host`);
        this.kinds.add(set);
        for (const n of set.names) this.#commandHandlers.set(n, { domain, fn: handler as unknown as (cmd: Command, t: SimTime) => void });
      },
      exposePorts: (ports) => {
        requireRegistering('exposePorts');
        if (this.#ports.has(domain)) throw new KernelError('state', `${domain}: exposePorts may be called only once`);
        this.#ports.set(domain, this.#wrapPorts(domain, ports));
      },
      portsOf: (target: string) => {
        if (!(mod.requires ?? []).includes(target)) throw new KernelError('state', `${domain}: '${target}' is not in its requires, so its ports are not available`);
        const ports = this.#ports.get(target);
        if (ports === undefined) throw new KernelError('state', `${domain}: '${target}' exposes no ports`);
        return ports;
      },
      micro: (p) => {
        requireRegistering('micro');
        requireRange(typeof p === 'object' && p !== null && typeof p.active === 'function', `${domain}: not a micro participant`);
        this.#micro.push({ domain, fn: p });
      },
    } as RegisterContext;
    // Module wrappers copy the context with `{ ...ctx }`, which must not trip over a missing world.
    if (world === undefined) Object.defineProperty(ctx, 'world', { enumerable: false });
    return Object.freeze(ctx);
  }

  /** The read ports of a domain, for questions from outside. They change nothing. Call them between instants. */
  readPorts<P extends PortGroup>(domain: string): P {
    const ports = this.#ports.get(domain);
    if (ports === undefined) throw new KernelError('state', `'${domain}' exposes no ports`);
    return ports.read as P;
  }

  /** Wraps a domain's ports once: read ports run read-only, request ports in the owner's scope (ADR-032). */
  #wrapPorts(domain: string, ports: DomainPorts): DomainPorts {
    const wrap = (group: 'read' | 'request', call: (name: string, fn: () => unknown) => unknown): PortGroup => {
      const fns: unknown = ports[group];
      if (typeof fns !== 'object' || fns === null) throw new KernelError('state', `${domain}: exposePorts needs a '${group}' object`);
      const out: Record<string, (...args: never[]) => unknown> = {};
      for (const [name, fn] of Object.entries(fns as PortGroup)) {
        if (typeof fn !== 'function') throw new KernelError('state', `${domain}: ${group} port '${name}' is not a function`);
        out[name] = (...args) => {
          if (!this.#built) throw new KernelError('state', `${domain}.${name}: ports can be called from init() on, not in register()`);
          return call(name, () => fn(...args));
        };
      }
      return Object.freeze(out);
    };
    return Object.freeze({
      read: wrap('read', (_, fn) => this.#audit.readOnly(fn)),
      request: wrap('request', (name, fn) => {
        if (this.#registry.readOnly) throw new ReadOnlyViolation('request', `${domain}.${name}`);
        return this.#audit.request(domain, fn);
      }),
    });
  }

  #collectExtras(): void {
    const domainIds = this.#registry.domains();
    for (const mod of this.#modules) {
      const chunks = mod.extraChunks?.() ?? [];
      const names: string[] = [];
      chunks.forEach((c, i) => {
        requireRange(typeof c.name === 'string' && NAME_PATTERN.test(c.name), `${mod.name}: invalid extra chunk name '${String(c.name)}'`);
        requireRange(!names.includes(c.name), `${mod.name}: extra chunk '${c.name}' declared twice`);
        requireRange(Number.isInteger(c.version) && c.version >= 0 && c.version <= 0xffff, `${mod.name}.${c.name}: version must be a u16`);
        requireRange(i < 0xff, `${mod.name}: at most 255 extra chunks`);
        names.push(c.name);
        this.#extras.push({ domain: mod.name, id: storeChunkId(domainIds.indexOf(mod.name), EXTRA_CHUNK_BASE + i), chunk: c });
      });
    }
    for (const s of this.#registry.stores()) {
      requireRange(s.storeId < EXTRA_CHUNK_BASE, `domain ${domainIds[s.domainId] ?? '?'} has too many stores (ids from ${EXTRA_CHUNK_BASE} are reserved)`);
    }
  }

  #targets(): KernelTargets {
    return { clock: this.#clock, registry: this.#registry, scheduler: this.#scheduler, bus: this.#bus, commands: this.#commands };
  }

  #requireBetweenInstants(what: string): void {
    if (this.#advancing) throw new KernelError('state', `${what} is only allowed between instants (not during advanceTo)`);
  }
}

function composeDomains(modules: readonly DomainModule[]): DomainTable<string> {
  requireRange(Array.isArray(modules) && modules.length > 0, 'a simulation needs at least one domain module');
  const spec: Record<string, number> = {};
  const seen: string[] = [];
  for (const m of modules) {
    requireRange(typeof m === 'object' && m !== null && typeof m.register === 'function', 'not a domain module');
    requireRange(typeof m.name === 'string' && NAME_PATTERN.test(m.name), `invalid domain name '${String(m.name)}'`);
    if (seen.includes(m.name)) throw new KernelError('state', `domain '${m.name}' is listed twice`);
    for (const r of m.requires ?? []) {
      if (!seen.includes(r)) throw new KernelError('state', `domain '${m.name}' requires '${r}', which must be listed before it`);
    }
    seen.push(m.name);
    spec[m.name] = m.order;
  }
  return defineDomains(spec);
}

function checkPacks(config: SimConfig, packs: readonly LoadedPack<SectionSchemas>[]): void {
  const want = config.dataPacks;
  if (packs.length !== want.length) throw new KernelError('state', `config pins ${want.length} data packs, ${packs.length} loaded`);
  for (const pin of want) {
    const p = packs.find((x) => x.manifest.id === pin.id);
    if (p === undefined) throw new KernelError('state', `data pack '${pin.id}' is not loaded`);
    if (p.manifest.version !== pin.version || p.hash !== pin.hash) {
      throw new KernelError('state', `data pack '${pin.id}': loaded ${p.manifest.version} (hash ${p.hash}), config pins ${pin.version} (hash ${pin.hash})`);
    }
  }
}

function packMap(packs: readonly LoadedPack<SectionSchemas>[]): ReadonlyDetMap<string, LoadedPack<SectionSchemas>> {
  const m = new DetMap<string, LoadedPack<SectionSchemas>>();
  for (const p of packs) m.set(p.manifest.id, p);
  return m;
}

/** `Simulation.create`. */
export function createSimulation(config: SimConfig, modules: readonly DomainModule[], opts: SimulationOptions = {}): Simulation {
  return Simulation.create(config, modules, opts);
}

/** `Simulation.restore`. */
export function restoreSimulation(bytes: Uint8Array, config: SimConfig, modules: readonly DomainModule[], opts: RestoreSimulationOptions = {}): Promise<Result<Simulation, SnapshotError>> {
  return Simulation.restore(bytes, config, modules, opts);
}

