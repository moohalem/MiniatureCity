/**
 * `pnpm contacts`: counts everything, a scene on each processor, and compares it (exit 1 if something fails).
 * `pnpm contacts <part of a name>`: only these scenes, without a comparison. `--save` writes `last.json`: only with a new count that the Reviewer has read.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { countOf, judge, MEASURES, type Count, type Exception, type Finding, type Measure } from './judge.js';
import { SCENES } from './scenes.js';
import { watch } from './watch.js';

const file = (name: string): string => `tools/contacts/${name}`;
const read = (name: string): unknown => JSON.parse(readFileSync(file(name), 'utf8'));

if (!isMainThread) parentPort!.postMessage(watch(SCENES[workerData as number]!));
else {
  const args = process.argv.slice(2);
  const part = args.find((arg) => !arg.startsWith('--'));
  const chosen = SCENES.map((_, index) => index).filter((index) => part === undefined || SCENES[index]!.name.includes(part));
  if (chosen.length === 0) throw new Error(`no scene has '${part}' in its name`);
  const results: Finding[][] = [];
  const queue = [...chosen];
  const work = async (): Promise<void> => {
    for (let index = queue.shift(); index !== undefined; index = queue.shift()) {
      const started = Date.now();
      results[index] = await new Promise<Finding[]>((resolve, reject) => {
        new Worker(new URL(import.meta.url), { workerData: index }).once('message', resolve).once('error', reject);
      });
      console.log(`${SCENES[index]!.name}: ${((Date.now() - started) / 1000).toFixed(0)} s`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), chosen.length) }, work));
  const findings = results.flat();
  console.log(['', 'Every contact and share:', ...findings.map(({ measure, kind, scene, detail, value }) => `  ${measure} | ${scene} | ${kind} | ${detail}${value === 1 ? '' : ` | ${value.toFixed(2)}%`}`), ''].join('\n'));
  const count = countOf(findings);
  if (part !== undefined) console.log(JSON.stringify(count, null, 2));
  else {
    const last = read('last.json') as { commit: string; date: string; count: Count };
    const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const { failures, lines } = judge(count, last.count, read('exceptions.json') as Exception[]);
    console.log([`Contacts at ${commit}. The last count is of ${last.date}, ${last.commit}.`, ...lines].join('\n'));
    if (process.env['GITHUB_ACTIONS'] !== undefined) for (const failure of failures) console.log(`::error::${failure}`);
    if (args.includes('--save')) writeFileSync(file('last.json'), `${JSON.stringify({ commit, date: new Date().toISOString().slice(0, 10), count: Object.fromEntries(Object.entries(count).filter(([measure]) => !MEASURES[measure as Measure].isShare)) }, null, 2)}\n`);
    process.exitCode = failures.length > 0 ? 1 : 0;
  }
}
