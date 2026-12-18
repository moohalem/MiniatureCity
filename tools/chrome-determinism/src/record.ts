/**
 * Node-side helpers of the Chrome determinism check (T8.2): turn the browser's result into a run
 * record that `tools/determinism-diff` compares with the Node record, and compare final hash detail
 * store by store when the runs diverge.
 */
import { parseRunRecord, recordLine, type Checkpoint, type RunRecordHeader } from '@cityscape/sim-host';

export const CHROME_PRODUCER = 'cityscape-chrome-worker/phase-0';

export interface BrowserResult {
  readonly config: unknown;
  readonly configId: number;
  readonly now: number;
  readonly dropped: number;
  readonly checkpoints: readonly unknown[];
}

/**
 * The browser run as NDJSON. The header takes `until`, `detail` and `reproduce` from the Node
 * record (the run that was asked for) but the config and its id from the browser, so a config
 * mismatch shows up as `incompatible`. The text is parsed back to validate the browser's values.
 */
export function browserRecordText(nodeHeader: RunRecordHeader, run: BrowserResult): string {
  if (run.dropped !== 0) throw new RangeError(`the worker dropped ${run.dropped} minute checkpoints (minuteHistory too small)`);
  const header: RunRecordHeader = { ...nodeHeader, config: run.config as RunRecordHeader['config'], configId: run.configId, detail: 'domains', detailEvery: 1, producer: CHROME_PRODUCER };
  let text = recordLine(header);
  for (const c of run.checkpoints) text += recordLine(c as Checkpoint);
  text += recordLine({ end: { t: run.now, checkpoints: run.checkpoints.length } });
  const parsed = parseRunRecord(text);
  if (!parsed.ok) throw new RangeError(`the browser result is not a valid run record (line ${parsed.error.line}): ${parsed.error.message}`);
  return text;
}

/** Keys (`domain`, `domain/store`, `domain/store#segment`, `contributor:name`) whose hashes differ. */
export function detailDifferences(a: Checkpoint, b: Checkpoint): string[] {
  const out: string[] = [];
  const diff = (prefix: string, x: Readonly<Record<string, number>> | undefined, y: Readonly<Record<string, number>> | undefined): void => {
    for (const k of [...new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])].sort()) if (x?.[k] !== y?.[k]) out.push(`${prefix}${k}`);
  };
  diff('', a.domains, b.domains);
  diff('contributor:', a.contributors, b.contributors);
  const stores = [...new Set([...Object.keys(a.stores ?? {}), ...Object.keys(b.stores ?? {})])].sort();
  for (const s of stores) {
    const x = a.stores?.[s];
    const y = b.stores?.[s];
    if (x?.hash === y?.hash) continue;
    out.push(s);
    diff(`${s}#`, x?.segments, y?.segments);
  }
  return out;
}
