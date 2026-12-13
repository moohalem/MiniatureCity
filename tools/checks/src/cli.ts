#!/usr/bin/env node
/**
 * Proves that the guard rails reject what they claim to reject (PHASE_0_PLAN.md A0-4, T0.2, T0.3).
 * Runs ESLint and dependency-cruiser on tools/lint-fixtures and compares each file's reported
 * rules with its `// expect:` header. Exits non-zero on any mismatch.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, parseExpectation } from './expectations.js';

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../..');
const bin = (name: string): string => join(root, 'tools', 'lint', 'node_modules', '.bin', name);
const toPosix = (p: string): string => p.split(sep).join('/');

function listTs(dir: string): string[] {
  return readdirSync(dir)
    .flatMap((name) => {
      const p = join(dir, name);
      return statSync(p).isDirectory() ? listTs(p) : p.endsWith('.ts') ? [p] : [];
    })
    .sort();
}

interface Row { readonly tool: string; readonly file: string; readonly ok: boolean; readonly detail: string }

function check(tool: string, base: string, files: readonly string[], reported: Map<string, Set<string>>): Row[] {
  return files.map((abs) => {
    const file = toPosix(relative(base, abs));
    const expectation = parseExpectation(readFileSync(abs, 'utf8'));
    if (expectation.kind === 'missing') return { tool, file, ok: false, detail: 'missing or invalid "// expect:" header' };
    const verdict = judge(expectation, reported.get(file) ?? []);
    const want = expectation.kind === 'clean' ? 'clean' : expectation.rules.join(', ');
    const detail = verdict.ok
      ? `rejected as expected: ${want}`.replace('rejected as expected: clean', 'passes (clean)')
      : `expected [${want}]; missing [${verdict.missing.join(', ')}]; unexpected [${verdict.unexpected.join(', ')}]`;
    return { tool, file, ok: verdict.ok, detail };
  });
}

function runEslint(): Row[] {
  const dir = join(root, 'tools', 'lint-fixtures', 'eslint');
  const files = listTs(dir);
  const res = spawnSync(bin('eslint'), ['--no-ignore', '--format', 'json', ...files], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (res.stdout.trim() === '') throw new Error(`eslint produced no output (exit ${res.status}): ${res.stderr}`);
  const results = JSON.parse(res.stdout) as { filePath: string; messages: { ruleId: string | null; message: string }[] }[];
  const reported = new Map<string, Set<string>>();
  for (const r of results) {
    reported.set(toPosix(relative(dir, r.filePath)), new Set(r.messages.map((m) => m.ruleId ?? `fatal: ${m.message}`)));
  }
  return check('eslint', dir, files, reported);
}

function runDepcruise(): Row[] {
  const dir = join(root, 'tools', 'lint-fixtures', 'deps');
  const files = listTs(dir);
  const res = spawnSync(
    bin('depcruise'),
    ['--config', join(root, '.dependency-cruiser.cjs'), '--output-type', 'json', 'packages', 'apps'],
    { cwd: dir, encoding: 'utf8', maxBuffer: 64 << 20 },
  );
  if (res.stdout.trim() === '') throw new Error(`depcruise produced no output (exit ${res.status}): ${res.stderr}`);
  const out = JSON.parse(res.stdout) as { summary: { violations: { from: string; rule: { name: string } }[] } };
  const reported = new Map<string, Set<string>>();
  for (const v of out.summary.violations) {
    const set = reported.get(v.from) ?? new Set<string>();
    set.add(v.rule.name);
    reported.set(v.from, set);
  }
  return check('depcruise', dir, files, reported);
}

const rows = [...runEslint(), ...runDepcruise()];
for (const r of rows) process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'}  ${r.tool.padEnd(9)} ${r.file.padEnd(48)} ${r.detail}\n`);
const failed = rows.filter((r) => !r.ok).length;
process.stdout.write(`\n${rows.length - failed}/${rows.length} fixtures behave as declared.\n`);
process.exitCode = failed === 0 ? 0 : 1;
