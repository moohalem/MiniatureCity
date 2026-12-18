# @cityscape/data

L0 data packs (ADR-025, ARCHITECTURE.md §5, PHASE_0_PLAN T5.2): manifest schema (Zod), strict JSON
reader, loader and canonical pack hash. Imports only `@cityscape/kernel` and `zod` (4.6.7, pinned);
no Node, browser, rendering or domain code. **Defines no content sections**: each consuming package
owns its section schemas and passes them to `definePackSchema`.

## Pack document

One JSON document per pack:

```json
{
  "manifest": { "format": 1, "id": "core.base", "version": "1.0.0", "title": "Base content", "description": "optional" },
  "sections": { "<section name>": "<any JSON, validated by the consumer's Zod schema>" }
}
```

| Field | Rule |
| --- | --- |
| `manifest.format` | `PACK_FORMAT` = 1 (the document format; other values are refused) |
| `manifest.id` | `PACK_ID_PATTERN` `^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$`, ≤ 64 characters |
| `manifest.version` | `MAJOR.MINOR.PATCH`, no leading zeros, no pre-release/build suffix |
| `manifest.title` | 1–120 characters |
| `manifest.description` | optional, ≤ 2000 characters |
| `sections` | keys match `SECTION_NAME_PATTERN` `^[a-z][A-Za-z0-9_]*$`; exactly the sections of the schema (optional ones may be absent) |

Every object is strict: unknown keys are errors, never ignored.

## API

```ts
const schema = definePackSchema({ items: z.array(Item), settings: Settings });   // throws KernelError('range') for bad names
const r = loadPack(text, schema, { id: 'core.base', version: '1.0.0', hash: 0x9b182418 }); // expectation optional (example value)
if (r.ok) r.value.sections.items;   // typed from the Zod schemas, deep-frozen
r.value.hash;                       // u32
r.value.ref;                        // { id, hash }: kernel DataPackRef for snapshot headers
```

`loadPack` takes text, not paths: reading files or fetching is the host's job. It never throws for a
bad pack (only for caller mistakes: an invalid expectation or a schema not built by
`definePackSchema`). Errors are `DataIssue { path, code, message }`:

| Code | Cause |
| --- | --- |
| `syntax` | not JSON (message ends with `line L, column C`) |
| `duplicate-key` | an object has the same key twice (`JSON.parse` would silently keep the last) |
| `reserved-key` | the key `"__proto__"` (Zod and plain object code turn it into a prototype change, so used and hashed values would differ) |
| `too-deep`, `too-large` | nesting > `MAX_PACK_DEPTH` (64), text > `MAX_PACK_TEXT_LENGTH` (16 Mi code units) |
| `schema` | manifest or section validation (all issues, Zod messages), or schema output that is not exact JSON |
| `mismatch` | valid pack but not the expected id, version or hash |

Paths look like `$.manifest.id`, `$.sections.items[2].weight`, `$.sections.map["odd key"]`. Issues
are sorted by path, then code, then message. The JSON reader stops at its first problem; schema and
expectation issues are all reported.

## Pack hash

`packHash(document)` = xxHash32 (seed `PACK_HASH_SEED` = 0) of the UTF-8 bytes of the kernel's
canonical JSON of the **whole** document (manifest and sections), as a u32. `loadPack` hashes the
**validated output** `{ manifest, sections }`, i.e. the values the simulation uses after any Zod
defaults, transforms or coercions, not the raw text. That output must be exact JSON (no
`undefined`, `-0`, non-finite numbers, `Map`s, functions or class instances); otherwise the load
fails with a `schema` issue at the offending path. For schemas without defaults or transforms the
output equals the file content, so the hash is also the content hash; with them, a change to a
default or transform changes the hash, as it changes the loaded values.

- Canonical JSON: object keys sorted by UTF-16 code unit, no whitespace, numbers as
  `JSON.stringify` writes them. The hash depends on values only: key order, whitespace and number
  spelling (`1`, `1.0`, `1e0`) do not change it; array order does.
- `-0` is read as `0`, so the value a domain uses is the value that was hashed.
- Id and version are inside the hashed document, so a version bump always changes the hash.
- It is the `hash` of the kernel snapshot header's `dataPacks[]` entries (`DataPackRef { id, hash: u32 }`,
  plan §9.3 F4), so PR E's assumption holds with no kernel change (plan §9.4 G6).
- It is an identity check against accidental drift, not a security digest: 32 bits can collide and
  anyone can produce a pack with a chosen hash.
- The golden value of `test/fixtures/toy-pack.json` is pinned in `test/data.test.ts`; changing the
  hash rules changes every recorded run identity and needs a recorded reason.

## Tests

`test/fixtures/toy-pack.json` is the representative pack (neutral content), with its schema in
`test/toy-schema.ts`.
