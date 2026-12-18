/**
 * Child Node processes for cross-process checks. Every child is tracked until it exits; a timeout
 * kills it, and if this process exits first, the remaining children are killed with it, so a
 * failed or interrupted check leaves no orphans.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError } from './errors.js';

export interface ChildResult {
  readonly pid: number | undefined;
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

const live = new Set<ChildProcess>();
let exitHookInstalled = false;

function killAll(): void {
  for (const c of live) c.kill('SIGKILL');
}

/** Pids of children still running (tests use it to prove none are left behind). */
export const liveChildren = (): number[] => [...live].map((c) => c.pid ?? -1);

/** The built CLI entry (`dist/src/main.js`), found next to this module or from its source path. */
export function cliEntry(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, 'main.js'), join(here, '..', 'dist', 'src', 'main.js')];
  for (const c of candidates) if (existsSync(c) && c.endsWith('.js')) return c;
  throw new UsageError(`cannot find the built CLI (looked for ${candidates.join(', ')}); run 'pnpm build' first`);
}

/** Runs `node <script> ...args` and collects its output. Never rejects. */
export function runNode(script: string, args: readonly string[], opts: { cwd: string; timeoutMs: number }): Promise<ChildResult> {
  if (!exitHookInstalled) {
    process.once('exit', killAll);
    exitHookInstalled = true;
  }
  return new Promise((resolveResult) => {
    const child = spawn(process.execPath, [script, ...args], { cwd: opts.cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    live.add(child);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d: string) => (stderr += d));
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, opts.timeoutMs);
    let finished = false;
    const done = (code: number | null, signal: NodeJS.Signals | null): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      live.delete(child);
      resolveResult({ pid: child.pid, code, signal, stdout, stderr, timedOut });
    };
    child.once('error', (e) => {
      stderr += String(e);
      done(null, null);
    });
    child.once('close', done);
  });
}
