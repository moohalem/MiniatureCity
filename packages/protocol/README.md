# @cityscape/protocol

L0 message shapes between the simulation host and its clients (ARCHITECTURE.md §5, §9;
SIMULATION_DESIGN.md §6, §9; RENDERING_ARCHITECTURE.md §3.1; PHASE_0_PLAN T5.3). Imports only
`@cityscape/kernel`; no rendering, browser or Node APIs, no domain-specific kinds.

## Rules for every shape

- Plain values only: `null`, booleans, finite numbers, strings, arrays, plain objects (frames add
  transferred `ArrayBuffer`s). No functions, class instances, `Map`/`Set`, `undefined` fields or
  hidden state, so values survive `structuredClone`/`postMessage` and JSON unchanged. Shapes are
  `type` aliases, and tests check each one extends the kernel's `JsonValue` at compile time.
- **Validation boundary:** the receiver validates everything that crosses the worker boundary or
  comes from a file. Validators return `Result<T, ProtocolError>` and never throw for bad input;
  on success they return a frozen copy. They throw `KernelError('range')` only for caller mistakes.
- `ProtocolError { code, path, message }`, codes `bad-shape`, `unknown-kind`, `bad-value`,
  `unsupported-version`; `path` is a JSON path (`$.args.a[1]`).
- `-0`, `NaN` and infinities are refused everywhere (no exact JSON form; plan §9.3 F11).
- **Versioning:** `PROTOCOL_VERSION` = 1 versions commands, queries and event-log records (query
  envelopes carry it as `v`; log streams state it once in their header). Frames have their own
  `FRAME_SCHEMA` = 1 in every header. A reader refuses versions it does not know.

## Commands (`commands.ts`)

| Kind | Shape | Class | Handling |
| --- | --- | --- | --- |
| `setSpeed` | `{ k, speed: 1 \| 5 \| 30 \| 120 \| 600 }` | time control | host pacing loop, at once; never stamped, queued, logged or hashed |
| `pause`, `resume` | `{ k }` | time control | same |
| `save`, `load` | `{ k, slot }`, slot `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` | session | host, between instants (PR G) |
| any other `k` | kernel `Command` | domain | `k` must be in the run's closed list (`KindRegistry.commandNames()`); stamped `applyAt = now + 1 ms` (D1) and logged |

`validateCommand<D>(value, domainKinds)` checks host commands field by field (no extra fields) and
domain commands with the kernel's `checkCommand` (which itself refuses `-0` since Phase 1 PR 0)
plus the protocol's own `-0` rule; a `bad-value` path is the offending value's path, from the
kernel's `CommandError.at` (for example `$.nested.list[1]`). `HOST_COMMAND_KINDS` are
reserved: passing one in `domainKinds` throws. `isTimeControl(c)` and `isHostCommand(c)` classify.
The rest of SIMULATION §6 (`setAttention`, `setWeather`, `triggerEvent`, `closeRoad`,
`declareHoliday`, `governor`) is added with the systems that consume it.

## Frame header (`frame.ts`)

`FrameHeader { schema, seq, now: SimTime, speed, attentionVersion }`, binary little-endian,
`FRAME_HEADER_BYTES` = 24:

| Offset | Type | Field |
| --- | --- | --- |
| 0 | u16 | `schema` = `FRAME_SCHEMA` |
| 2 | u16 | reserved, must be 0 |
| 4 | u32 | `seq` |
| 8 | f64 | `now` (integer ms; a u32 would overflow after 49.7 game days) |
| 16 | f32 | `speed` (achieved; 0 when paused; must be exactly representable as f32) |
| 20 | u32 | `attentionVersion` |

`writeFrameHeader(view, h, offset?)` throws for an invalid header; `readFrameHeader(view, offset?)`
and `validateFrameHeader(value)` return `Result`. Entity sections arrive in Phase 3+.

## Queries (`query.ts`)

`QueryRequest { v: 1, id: u32, kind: dotted name, args: JSON object }` →
`QueryResponse { v: 1, id, ok: true, result: JSON } | { v: 1, id, ok: false, error: { code, message } }`,
error codes `unsupported-version`, `unknown-kind`, `bad-args`, `not-found`, `failed`. Queries are
read-only, never logged or hashed, and work while paused. `validateQueryRequest(value, kinds)`
takes the receiver's closed list of kinds; each handler validates its own `args`. JSON values are
copied with depth ≤ `MAX_JSON_DEPTH` (16) and no `"__proto__"` keys.

## Worker channel (`channel.ts`, PR I)

Envelopes between the page thread and the simulation worker, each `{ v: 1, t, … }`:

| Direction | `t` | Fields | Answer |
| --- | --- | --- | --- |
| page → worker | `command` | `id` u32, `command` (JSON; checked by `validateCommand` in the host) | one `command-result` with the same `id` |
| page → worker | `query` | `request` (a `QueryRequest`; checked by the host with its kinds) | one `query-result` |
| page → worker | `shutdown` | — | `closed` |
| worker → page | `ready` | `configId` u32, `commandKinds`, `queryKinds`, `speed` preset, `paused` | sent once, first |
| worker → page | `frame` | `frame`: transferred `ArrayBuffer` starting with the frame header | — |
| worker → page | `command-result` | `id`, `ok: true, outcome` or `ok: false, error {code, path, message}` | — |
| worker → page | `query-result` | `response` (`QueryResponse`) | — |
| worker → page | `error` | `fatal`, `message` (≤ 4096 characters) | `fatal`: the simulation stopped |
| worker → page | `closed` | — | last message |

`validateToWorker` copies the payload (JSON-plain, no `-0`); `validateFromWorker` validates every
field and reads the frame header (`ReceivedFrame.header`).

## Event-log records (`event-log.ts`)

SIMULATION §9 exactly: `{ time: SimTime, seq, level: 'city' | 'domain' | 'trace' | 'debug', kind,
subject: u32 handle, data }`. `kind` is a dotted name ≤ 64 characters (`journey.disrupted`);
`data` is flat: ≤ 16 fields named like kernel names, values finite numbers or strings ≤ 256
characters. `validateEventLogRecord(value)` returns a frozen copy.
