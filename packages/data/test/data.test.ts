import { readFileSync } from 'node:fs';
import { canonicalJson, KernelError, xxhash32, utf8Encode, type JsonValue } from '@cityscape/kernel';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  definePackSchema,
  jsonPath,
  loadPack,
  MAX_PACK_DEPTH,
  MAX_PACK_TEXT_LENGTH,
  packHash,
  parseStrictJson,
  type DataIssue,
  type PackManifest,
} from '../src/index.js';
import { TOY_SCHEMA } from './toy-schema.js';

const TOY_TEXT = readFileSync(new URL('./fixtures/toy-pack.json', import.meta.url), 'utf8');
const toy = (): Record<string, unknown> => JSON.parse(TOY_TEXT) as Record<string, unknown>;
const text = (v: unknown): string => JSON.stringify(v);
const issues = (t: string, expect = {}): readonly DataIssue[] => {
  const r = loadPack(t, TOY_SCHEMA, expect);
  if (r.ok) throw new Error('expected the pack to be rejected');
  return r.error;
};
const withManifest = (patch: Record<string, unknown>): string => {
  const d = toy();
  return text({ ...d, manifest: { ...(d['manifest'] as object), ...patch } });
};
const rangeCode = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    return e instanceof KernelError ? e.code : `other: ${String(e)}`;
  }
  return 'no error';
};

/** The same document with every object's keys in reverse order. */
function reverseKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reverseKeys);
  if (typeof v === 'object' && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).reverse()) out[k] = reverseKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

describe('loadPack: the representative test pack', () => {
  it('loads, types and freezes the sections', () => {
    const r = loadPack(TOY_TEXT, TOY_SCHEMA);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = r.value;
    expect(p.manifest).toMatchObject({ format: 1, id: 'test.toy', version: '1.0.0', title: 'Toy test pack' });
    expect(p.sections.items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(p.sections.extras).toBeUndefined();
    expect(p.ref).toEqual({ id: 'test.toy', hash: p.hash });
    expect(Number.isInteger(p.hash) && p.hash >= 0 && p.hash <= 0xffff_ffff).toBe(true);
    expect(Object.isFrozen(p.sections.items[0]?.tags)).toBe(true);
    expect(Object.isFrozen(p.manifest)).toBe(true);
    expectTypeOf(p.sections.settings.scale).toEqualTypeOf<number>();
    expectTypeOf(p.sections.extras).toEqualTypeOf<number[] | undefined>();
    expectTypeOf(p.manifest).toEqualTypeOf<Readonly<PackManifest>>();
    // @ts-expect-error not a section of this schema
    void p.sections.nope;
  });

  it('hash is xxHash32 (seed 0) of the canonical JSON: golden value', () => {
    const doc = toy() as JsonValue;
    expect(packHash(doc)).toBe(xxhash32(utf8Encode(canonicalJson(doc)), 0));
    // Golden: changing the hash rules changes every recorded run identity (plan §9.4 G6).
    expect(packHash(doc)).toBe(GOLDEN_TOY_HASH);
  });

  it('accepts matching expectations', () => {
    const r = loadPack(TOY_TEXT, TOY_SCHEMA, { id: 'test.toy', version: '1.0.0', hash: GOLDEN_TOY_HASH });
    expect(r.ok).toBe(true);
  });
});

describe('pack hash invariants', () => {
  const hashOf = (t: string): number => {
    const r = loadPack(t, TOY_SCHEMA);
    if (!r.ok) throw new Error(JSON.stringify(r.error));
    return r.value.hash;
  };

  it('does not depend on key order, whitespace or number spelling', () => {
    const h = hashOf(TOY_TEXT);
    expect(hashOf(text(toy()))).toBe(h);
    expect(hashOf(text(reverseKeys(toy())))).toBe(h);
    expect(hashOf(JSON.stringify(reverseKeys(toy()), null, 4))).toBe(h);
    expect(hashOf(TOY_TEXT.replace('"scale": 1.5', '"scale": 15e-1'))).toBe(h);
    expect(hashOf(TOY_TEXT.replace('"weight": 1,', '"weight": 1.0,'))).toBe(h);
    expect(hashOf(TOY_TEXT.replace('"label": "toy"', '"label": "\\u0074oy"'))).toBe(h);
  });

  it('changes with any value, the id or the version', () => {
    const h = hashOf(TOY_TEXT);
    expect(hashOf(TOY_TEXT.replace('"weight": 0.25', '"weight": 0.5'))).not.toBe(h);
    expect(hashOf(withManifest({ version: '1.0.1' }))).not.toBe(h);
    expect(hashOf(withManifest({ id: 'test.toy2' }))).not.toBe(h);
    expect(hashOf(withManifest({ description: 'other' }))).not.toBe(h);
    // array order is content
    const d = toy();
    const s = d['sections'] as { items: unknown[] };
    expect(hashOf(text({ ...d, sections: { ...s, items: [...s.items].reverse() } }))).not.toBe(h);
  });

  it('reads -0 as 0, so the hashed value is the used value', () => {
    const t = TOY_TEXT.replace('"weight": 1,', '"weight": -0,');
    const r = loadPack(t, TOY_SCHEMA);
    expect(r.ok && Object.is(r.value.sections.items[0]?.weight, 0)).toBe(true);
    expect(hashOf(t)).toBe(hashOf(TOY_TEXT.replace('"weight": 1,', '"weight": 0,')));
  });
});

describe('manifest validation (path-specific errors)', () => {
  const cases: [string, Record<string, unknown>, string][] = [
    ['wrong format', { format: 2 }, '$.manifest.format'],
    ['format as string', { format: '1' }, '$.manifest.format'],
    ['upper-case id', { id: 'Test.toy' }, '$.manifest.id'],
    ['id with a space', { id: 'test toy' }, '$.manifest.id'],
    ['id ending with a dot', { id: 'test.' }, '$.manifest.id'],
    ['id too long', { id: `a${'b'.repeat(64)}` }, '$.manifest.id'],
    ['version not semver', { version: '1.0' }, '$.manifest.version'],
    ['version with leading zero', { version: '01.0.0' }, '$.manifest.version'],
    ['version with pre-release', { version: '1.0.0-beta' }, '$.manifest.version'],
    ['empty title', { title: '' }, '$.manifest.title'],
    ['title not a string', { title: 7 }, '$.manifest.title'],
    ['description too long', { description: 'x'.repeat(2001) }, '$.manifest.description'],
    ['missing id', { id: undefined }, '$.manifest.id'],
    ['unknown manifest key', { author: 'me' }, '$.manifest'],
  ];
  for (const [what, patch, path] of cases) {
    it(`rejects ${what} at ${path}`, () => {
      const got = issues(withManifest(patch));
      expect(got.map((i) => [i.path, i.code])).toEqual([[path, 'schema']]);
      expect(got[0]?.message.length).toBeGreaterThan(0);
    });
  }

  it('names the unknown key in the message', () => {
    expect(issues(withManifest({ author: 'me' }))[0]?.message).toContain('author');
  });

  it('rejects a document that is not { manifest, sections }', () => {
    expect(issues('[]').map((i) => i.path)).toEqual(['$']);
    expect(issues(text({ sections: {} })).map((i) => i.path)).toContain('$.manifest');
    expect(issues(text({ ...toy(), extra: 1 })).map((i) => [i.path, i.code])).toEqual([['$', 'schema']]);
  });
});

describe('section validation (path-specific errors)', () => {
  const withSections = (patch: Record<string, unknown>): string => {
    const d = toy();
    return text({ ...d, sections: { ...(d['sections'] as object), ...patch } });
  };

  it('reports deep paths, sorted, all at once', () => {
    const got = issues(
      withSections({
        items: [
          { id: 'a', weight: 1, tags: ['x', 3] },
          { id: 'B', weight: -1, tags: [] },
        ],
        settings: { scale: 0, enabled: true, label: 'toy' },
      }),
    );
    expect(got.map((i) => i.path)).toEqual(['$.sections.items[0].tags[1]', '$.sections.items[1].id', '$.sections.items[1].weight', '$.sections.settings.scale']);
    expect(got.every((i) => i.code === 'schema')).toBe(true);
    expect(Object.isFrozen(got)).toBe(true);
  });

  it('reports manifest and section problems together', () => {
    const d = toy();
    const t = text({ manifest: { ...(d['manifest'] as object), version: 'x' }, sections: { ...(d['sections'] as object), items: [] } });
    expect(issues(t).map((i) => i.path)).toEqual(['$.manifest.version', '$.sections.items']);
  });

  it('rejects unknown and missing sections', () => {
    expect(issues(withSections({ mystery: 1 })).map((i) => i.path)).toEqual(['$.sections']);
    const d = toy();
    expect(issues(text({ ...d, sections: { items: (d['sections'] as { items: unknown }).items } })).map((i) => i.path)).toEqual(['$.sections.settings']);
  });

  it('quotes keys that are not identifiers in paths', () => {
    const s = definePackSchema({ map: z.record(z.string(), z.number()) });
    const d = toy();
    const r = loadPack(text({ manifest: d['manifest'], sections: { map: { 'odd key': 'x' } } }), s);
    expect(r.ok ? [] : r.error.map((i) => i.path)).toEqual(['$.sections.map["odd key"]']);
  });

  it('rejects a "__proto__" key (Zod would drop it from the output but the hash would include it)', () => {
    const s = definePackSchema({ map: z.record(z.string(), z.number()) });
    const t = `{"manifest":${text(toy()['manifest'])},"sections":{"map":{"a":2,"__proto__":{"polluted":1}}}}`;
    const r = loadPack(t, s);
    expect(r.ok ? [] : r.error.map((i) => [i.path, i.code])).toEqual([['$.sections.map.__proto__', 'reserved-key']]);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    // other prototype-ish names are plain data
    const r2 = loadPack(`{"manifest":${text(toy()['manifest'])},"sections":{"map":{"constructor":1,"prototype":2}}}`, s);
    expect(r2.ok && Object.keys(r2.value.sections.map)).toEqual(['constructor', 'prototype']);
  });
});

describe('strict JSON reader', () => {
  const one = (t: string): DataIssue | undefined => {
    const r = parseStrictJson(t);
    return r.ok ? undefined : r.error[0];
  };

  it('parses what JSON.parse parses', () => {
    for (const t of ['0', '-1.5e3', '"a\\n\\u00e9\\"\\/"', '[1,[2,{}],[]]', ' {"a" : null , "b":[true,false]} ', '1E+2', '{}']) {
      const r = parseStrictJson(t);
      expect(r.ok && r.value).toEqual(JSON.parse(t));
    }
  });

  it('rejects a duplicate key with its path (JSON.parse would keep the last)', () => {
    expect(one('{"a":{"b":[{"c":1,"c":2}]}}')).toEqual({ path: '$.a.b[0].c', code: 'duplicate-key', message: 'key "c" appears more than once' });
    expect(issues(TOY_TEXT.replace('"scale": 1.5,', '"scale": 1.5, "scale": 2,'))).toEqual([
      { path: '$.sections.settings.scale', code: 'duplicate-key', message: 'key "scale" appears more than once' },
    ]);
  });

  it('rejects syntax errors with path, line and column', () => {
    expect(one('{"a":\n  [1,,2]}')).toEqual({ path: '$.a[1]', code: 'syntax', message: 'unexpected character "," at line 2, column 6' });
    for (const bad of ['', '{', '{"a"}', '{"a":1,}', '[1 2]', '01', '1.', '.5', '+1', 'NaN', 'Infinity', 'tru', "{'a':1}", '{a:1}', '"\t"', '"\\x"', '"\\u12G4"', '"abc', '1 2', '\uFEFF{}', '[1]]', '1e400', '-']) {
      const i = one(bad);
      expect(i?.code, bad).toBe('syntax');
      expect(i?.message, bad).toMatch(/line \d+, column \d+$/);
    }
    expect(one('//c\n{}')?.code).toBe('syntax');
  });

  it('limits depth and size', () => {
    const deep = (n: number): string => `${'['.repeat(n)}${']'.repeat(n)}`;
    expect(parseStrictJson(deep(MAX_PACK_DEPTH)).ok).toBe(true);
    expect(one(deep(MAX_PACK_DEPTH + 1))?.code).toBe('too-deep');
    expect(one(`{"a":${deep(MAX_PACK_DEPTH)}}`)).toMatchObject({ code: 'too-deep', path: `$.a${'[0]'.repeat(MAX_PACK_DEPTH - 1)}` });
    expect(one(' '.repeat(MAX_PACK_TEXT_LENGTH + 1))?.code).toBe('too-large');
    expect(one(42 as unknown as string)?.code).toBe('syntax');
  });

  it('jsonPath formats segments', () => {
    expect(jsonPath([])).toBe('$');
    expect(jsonPath(['a', 0, 'b c', '_x1', '1a'])).toBe('$.a[0]["b c"]._x1["1a"]');
  });
});

describe('expectations', () => {
  it('reports mismatching id, version and hash', () => {
    expect(issues(TOY_TEXT, { id: 'test.other', version: '2.0.0', hash: (GOLDEN_TOY_HASH + 1) >>> 0 }).map((i) => [i.path, i.code])).toEqual([
      ['$', 'mismatch'],
      ['$.manifest.id', 'mismatch'],
      ['$.manifest.version', 'mismatch'],
    ]);
  });

  it('refuses malformed expectations and schemas (programming errors)', () => {
    expect(rangeCode(() => loadPack(TOY_TEXT, TOY_SCHEMA, { hash: -1 }))).toBe('range');
    expect(rangeCode(() => loadPack(TOY_TEXT, TOY_SCHEMA, { hash: 2 ** 32 }))).toBe('range');
    expect(rangeCode(() => loadPack(TOY_TEXT, TOY_SCHEMA, { hash: 1.5 }))).toBe('range');
    expect(rangeCode(() => loadPack(TOY_TEXT, TOY_SCHEMA, { id: 'Bad' }))).toBe('range');
    expect(rangeCode(() => loadPack(TOY_TEXT, TOY_SCHEMA, { version: 'v1' }))).toBe('range');
    expect(rangeCode(() => loadPack(TOY_TEXT, {} as never))).toBe('range');
    expect(rangeCode(() => definePackSchema({ 'bad-name': z.number() }))).toBe('range');
    expect(rangeCode(() => definePackSchema({ ok: 1 as unknown as z.ZodNumber }))).toBe('range');
    expect(rangeCode(() => definePackSchema([] as never))).toBe('range');
  });
});

/** packHash of fixtures/toy-pack.json. Update only with a recorded reason (it is run identity). */
const GOLDEN_TOY_HASH = 2602050584;

describe('the hash describes the loaded values (schema defaults and transforms)', () => {
  const manifest = (): unknown => toy()['manifest'];
  const load = <S extends Record<string, z.ZodType>>(sections: S, values: unknown) => loadPack(text({ manifest: manifest(), sections: values }), definePackSchema(sections));
  const hashOfValues = (values: unknown): number => packHash({ manifest: manifest(), sections: values } as JsonValue);

  it('a transform changes the hash to that of the transformed value', () => {
    const r = load({ n: z.number().transform((n) => n + 1) }, { n: 1 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.sections.n).toBe(2);
    expect(r.value.hash).toBe(hashOfValues({ n: 2 }));
    expect(r.value.hash).not.toBe(hashOfValues({ n: 1 }));
    // two files that load to the same values have the same identity
    const same = load({ n: z.number() }, { n: 2 });
    expect(same.ok && same.value.hash).toBe(r.value.hash);
  });

  it('defaults and coercions are hashed as loaded', () => {
    const r = load({ cfg: z.strictObject({ a: z.number(), b: z.number().default(7) }), s: z.coerce.number() }, { cfg: { a: 1 }, s: '3' });
    expect(r.ok && r.value.sections).toEqual({ cfg: { a: 1, b: 7 }, s: 3 });
    expect(r.ok && r.value.hash).toBe(hashOfValues({ cfg: { a: 1, b: 7 }, s: 3 }));
  });

  it('rejects schema output that is not exact JSON, with its path', () => {
    const cases: [Record<string, z.ZodType>, string][] = [
      [{ x: z.number().transform(() => -0) }, '$.sections.x'],
      [{ x: z.number().transform(() => Number.NaN) }, '$.sections.x'],
      [{ x: z.strictObject({ y: z.number().transform(() => undefined) }) }, '$.sections.x.y'],
      [{ x: z.number().transform((n) => new Map([[n, n]])) }, '$.sections.x'],
      [{ x: z.number().transform(() => [1, () => 2]) }, '$.sections.x[1]'],
    ];
    for (const [sections, path] of cases) {
      const r = load(sections, { x: sections['x'] instanceof z.ZodObject ? { y: 1 } : 1 });
      expect(r.ok ? 'ok' : r.error.map((i) => [i.path, i.code]), path).toEqual([[path, 'schema']]);
    }
  });

  it('without transforms the hash equals the hash of the file content', () => {
    const r = loadPack(TOY_TEXT, TOY_SCHEMA);
    expect(r.ok && r.value.hash).toBe(packHash(JSON.parse(TOY_TEXT) as JsonValue));
  });
});
