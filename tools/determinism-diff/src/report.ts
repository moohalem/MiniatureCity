/** Human-readable reports. */
import type { BisectResult } from './bisect.js';
import type { Diagnosis, HashPair, Localisation } from './diagnose.js';

export const hex = (h: number | undefined): string => (h === undefined ? '(absent)' : (h >>> 0).toString(16).padStart(8, '0'));

/** `d<day> hh:mm:ss.mmm` (day 1 starts at game time 0). */
export function clock(t: number): string {
  const p = (n: number, w = 2): string => String(n).padStart(w, '0');
  const ms = t % 86_400_000;
  return `d${Math.floor(t / 86_400_000) + 1} ${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}.${p(ms % 1000, 3)}`;
}

const pair = (p: HashPair): string => `${p.name}  A ${hex(p.a)}  B ${hex(p.b)}`;
const list = (ps: readonly HashPair[] | undefined, none: string): string => (ps === undefined ? none : ps.length === 0 ? '(none)' : ps.map((p) => p.name).join(', '));

export function formatLocalisation(l: Localisation, indent = '  '): string[] {
  const out = [`${indent}localised to: ${l.level === 'global' ? 'nothing below the global hash' : l.level} (at ${clock(l.t)}, t=${l.t})`];
  for (const d of l.domains) out.push(`${indent}  domain   ${pair(d)}`);
  if (l.store !== undefined) out.push(`${indent}  store    ${pair(l.store)}`);
  if (l.column !== undefined) out.push(`${indent}  ${l.column.structural ? 'segment ' : 'column  '} ${pair(l.column)}${l.column.structural ? '  (structural: generations, live flags, free list or lengths)' : ''}`);
  out.push(`${indent}  differing stores:       ${list(l.stores, '(not recorded)')}`);
  if (l.segments !== undefined && l.segments.length > 1) out.push(`${indent}  differing columns of ${l.store?.name ?? '?'}: ${l.segments.map((s) => s.name).join(', ')}`);
  out.push(`${indent}  differing host state:   ${list(l.contributors, '(not recorded)')}`);
  return out;
}

export function formatReport(names: readonly [string, string], d: Diagnosis, b?: BisectResult): string {
  const title: Record<Diagnosis['verdict'], string> = {
    identical: 'IDENTICAL',
    incompatible: 'NOT COMPARABLE',
    divergent: 'DIVERGENT',
    insufficient: 'DIVERGENT (insufficient detail)',
  };
  const verdict = d.verdict === 'insufficient' && d.earliest === undefined ? (d.compared > 0 ? 'EQUAL WHERE COMPARED (insufficient coverage)' : 'INSUFFICIENT DATA') : title[d.verdict];
  const out = [`determinism-diff: ${verdict}`, `  A: ${names[0]}`, `  B: ${names[1]}`, `  common checkpoints compared: ${d.compared}`];
  if (d.earliest !== undefined) {
    out.push(`  earliest divergent checkpoint: ${clock(d.earliest.t)} (t=${d.earliest.t})  A ${hex(d.earliest.a)}  B ${hex(d.earliest.b)}`);
    out.push(`  last equal checkpoint: ${d.lastEqual === undefined ? 'none' : `${clock(d.lastEqual)} (t=${d.lastEqual})`}`);
  }
  if (d.localisation !== undefined) out.push(...formatLocalisation(d.localisation));
  if (b !== undefined) {
    out.push(`  bisection by game time (${b.rounds} rounds, ${b.probes} probe runs): ${b.status}`);
    out.push(`    ${b.message}`);
    if (b.status === 'found' && b.t !== undefined) {
      out.push(`    first differing instant: ${clock(b.t)} (t=${b.t})${b.lastEqual === undefined ? '' : `; equal at ${clock(b.lastEqual)} (t=${b.lastEqual})`}`);
      if (b.localisation !== undefined) out.push(...formatLocalisation(b.localisation, '    '));
    }
  }
  for (const n of d.notes) out.push(`  note: ${n}`);
  return `${out.join('\n')}\n`;
}
