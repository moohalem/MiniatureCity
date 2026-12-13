import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatExpectation, judge, parseExpectation } from '../src/expectations.js';

const ruleId = fc.stringMatching(/^[a-z][a-z0-9-]{0,24}$/).filter((s) => s !== 'clean');
const rules = fc.uniqueArray(ruleId, { minLength: 1, maxLength: 6 });

describe('expectations (property)', () => {
  it('format → parse round-trips to the sorted rule set', () => {
    fc.assert(
      fc.property(rules, (rs) => {
        const parsed = parseExpectation(`${formatExpectation({ kind: 'violations', rules: rs })}\nbody`);
        expect(parsed).toEqual({ kind: 'violations', rules: [...rs].sort() });
      }),
    );
  });

  it('judge partitions the symmetric difference exactly', () => {
    fc.assert(
      fc.property(rules, fc.array(ruleId, { maxLength: 8 }), (want, got) => {
        const v = judge({ kind: 'violations', rules: want }, got);
        const w = new Set(want);
        const g = new Set(got);
        expect(v.missing).toEqual([...w].filter((r) => !g.has(r)).sort());
        expect(v.unexpected).toEqual([...g].filter((r) => !w.has(r)).sort());
        expect(v.ok).toBe(v.missing.length === 0 && v.unexpected.length === 0);
      }),
    );
  });
});
