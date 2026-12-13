import { describe, expect, it } from 'vitest';
import { judge, parseExpectation } from '../src/expectations.js';

describe('parseExpectation', () => {
  it('reads a clean header', () => {
    expect(parseExpectation('// expect: clean\nexport {};')).toEqual({ kind: 'clean' });
  });

  it('reads, de-duplicates and sorts rule ids', () => {
    expect(parseExpectation('// expect: no-circular layer-kernel no-circular\n')).toEqual({
      kind: 'violations',
      rules: ['layer-kernel', 'no-circular'],
    });
  });

  it('rejects a missing header, an empty list and clean mixed with rules', () => {
    expect(parseExpectation('export const x = 1;').kind).toBe('missing');
    expect(parseExpectation('// expect:\n').kind).toBe('missing');
    expect(parseExpectation('// expect: clean no-circular\n').kind).toBe('missing');
  });

  it('only reads the first line', () => {
    expect(parseExpectation('export {};\n// expect: clean').kind).toBe('missing');
  });
});

describe('judge', () => {
  it('requires an exact match', () => {
    const e = { kind: 'violations', rules: ['a', 'b'] } as const;
    expect(judge(e, ['a', 'b']).ok).toBe(true);
    expect(judge(e, ['a'])).toEqual({ ok: false, missing: ['b'], unexpected: [] });
    expect(judge(e, ['a', 'b', 'c'])).toEqual({ ok: false, missing: [], unexpected: ['c'] });
  });

  it('treats clean as "no rule may report"', () => {
    expect(judge({ kind: 'clean' }, []).ok).toBe(true);
    expect(judge({ kind: 'clean' }, ['x']).unexpected).toEqual(['x']);
  });
});
