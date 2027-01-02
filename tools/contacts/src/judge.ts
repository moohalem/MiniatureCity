/** Compares a count with the goals of Phase 7, with what the owner accepted, and with the last count. The last count is never a goal. */

/** `limit` is the most that is allowed. A share is a percentage, and has no last count: only its limit says something. */
export const MEASURES = {
  'zebra crossings': { limit: 0, isShare: false, says: 'pairs of a person and a vehicle on a zebra crossing (Phase 7, criterion 3)' },
  'six windows': { limit: 30, isShare: false, says: 'pairs in the three cities with seed 1, at 08:00 and at 17:00; 1 in 100 of the 3,014 before Phase 7 (criterion 3)' },
  'fire engines': { limit: 0, isShare: false, says: 'pairs of a fire engine and somebody or something (criterion 12)' },
  'end of a concert': { limit: 0, isShare: false, says: 'pairs of a person and a vehicle in the whole city (criterion 12)' },
  'far because of people': { limit: 0, isShare: false, says: 'cars and buses more than 120 m from their place because of people (criterion 3a)' },
  'people off their place': { limit: 0, isShare: false, says: 'people more than 1.5 m to the side or 3 m behind (criterion 3a)' },
  'vehicles off their place, in %': { limit: 5, isShare: true, says: 'more than one car length, not because of people, the worst scene (criterion 3a)' },
  'vehicles off because of people, in %': { limit: 5, isShare: true, says: 'more than one car length, the worst scene (criterion 3a)' },
} as const;
export type Measure = keyof typeof MEASURES;

/** One contact, or one share. */
export interface Finding {
  readonly measure: Measure;
  /** Such as `bus, person waits`: what is new if it was not there in the last count. */
  readonly kind: string;
  /** 1, or the share. */
  readonly value: number;
  readonly scene: string;
  /** Who, when and where, to find it again. */
  readonly detail: string;
}

/** The number for each kind. */
export type Count = Partial<Record<Measure, Readonly<Record<string, number>>>>;

/** A contact that the owner has accepted, by a decision of their own. */
export interface Exception {
  readonly measure: Measure;
  readonly kind: string;
  /** At most so many. */
  readonly number: number;
  /** The date and the link of the owner's decision. */
  readonly decision: string;
  /** Until which phase it holds. */
  readonly phase: string;
}

export function countOf(findings: readonly Finding[]): Count {
  const count: Partial<Record<Measure, Record<string, number>>> = {};
  for (const { measure, kind, value } of findings) {
    const kinds = (count[measure] ??= {});
    kinds[kind] = MEASURES[measure].isShare ? Math.max(kinds[kind] ?? 0, value) : (kinds[kind] ?? 0) + value;
  }
  return count;
}

const sum = (kinds: Readonly<Record<string, number>>): number => Object.values(kinds).reduce((a, b) => a + b, 0);

export interface Verdict {
  readonly failures: readonly string[];
  readonly lines: readonly string[];
}

export function judge(count: Count, last: Count, exceptions: readonly Exception[]): Verdict {
  const failures: string[] = [];
  const lines: string[] = [];
  for (const measure of Object.keys(MEASURES) as Measure[]) {
    const { limit, isShare, says } = MEASURES[measure];
    const [now, before] = [count[measure] ?? {}, last[measure] ?? {}];
    const accepted = exceptions.filter((exception) => exception.measure === measure);
    // Only as many as the owner accepted, and only of that kind.
    const excused = accepted.reduce((all, { kind, number }) => all + Math.min(number, now[kind] ?? 0), 0);
    const [total, was] = [sum(now), sum(before)];
    const why: string[] = [];
    if (total - excused > limit) why.push('OVER THE GOAL');
    if (!isShare) {
      // Each kind on its own, so that fewer of one do not hide more of another.
      const more = Object.entries(now).filter(([kind, number]) => kind in before && number > before[kind]!);
      if (more.length > 0) why.push(`MORE than in the last count: ${more.map(([kind, number]) => `${kind} (${number} after ${before[kind]!})`).join('; ')}`);
      const fresh = Object.keys(now).filter((kind) => !(kind in before));
      if (fresh.length > 0) why.push(`NEW: ${fresh.join('; ')}`);
    }
    lines.push(`${why.length === 0 ? 'met ' : 'FAIL'} ${measure}: ${Number(total.toFixed(1))} (goal: at most ${limit}${isShare ? '' : `, last count ${was}`})${why.length === 0 ? '' : `: ${why.join('; ')}`}`);
    lines.push(`       ${says}`);
    if (!isShare) for (const [kind, number] of Object.entries(now).sort(([, a], [, b]) => b - a)) lines.push(`       ${String(number).padStart(4)} ${kind} (last count ${before[kind] ?? 0})`);
    if (why.length > 0) failures.push(`${measure}: ${Number(total.toFixed(1))}, ${why.join('; ')}`);
  }
  lines.push(exceptions.length === 0 ? 'Exceptions accepted by the owner: none.' : 'Exceptions accepted by the owner:');
  for (const { measure, kind, number, decision, phase } of exceptions) lines.push(`  ${measure}, ${kind}: at most ${number}, until ${phase} (${decision}); now ${count[measure]?.[kind] ?? 0}`);
  return { failures, lines };
}
