#!/usr/bin/env node
/**
 * Verifies the release artifact is truly standalone:
 *   1. static: exactly one file in dist/, no external <script>/<link>/<img>/url() references,
 *      no network APIs pointed at remote hosts;
 *   2. runtime: opens it from file:// in headless Chrome, with network access to
 *      anything but file: treated as a failure, and checks the city actually rendered.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { resolveBrowserExecutable } from './browser.mjs';

// XML namespace identifiers are strings, not network fetches.
const ALLOWED = [/^http:\/\/www\.w3\.org\//];

export function staticChecks(file) {
  const html = readFileSync(file, 'utf8');
  const problems = [];
  const dist = dirname(file);
  const files = readdirSync(dist);
  if (files.length !== 1) problems.push(`dist/ should contain exactly one file, found: ${files.join(', ')}`);
  for (const m of html.matchAll(/<(script|link|img|iframe|source|audio|video)\b[^>]*\b(src|href)\s*=\s*["']?([^"' >]+)/gi)) {
    const v = m[3];
    if (!/^(data:|#|blob:)/.test(v)) problems.push(`<${m[1]} ${m[2]}="${v}"> references an external resource`);
  }
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  for (const m of css.matchAll(/url\(\s*["']?([^"')]+)/gi)) {
    if (!/^(data:|#)/.test(m[1])) problems.push(`CSS url(${m[1]}) references an external resource`);
  }
  for (const m of css.matchAll(/@import\s+([^;]+)/gi)) problems.push(`CSS @import ${m[1]}`);
  for (const m of html.matchAll(/(?:fetch|importScripts|import)\s*\(\s*["'`](https?:\/\/[^"'`]+)/g)) problems.push(`code loads ${m[1]}`);
  const urls = new Set([...html.matchAll(/https?:\/\/[^\s"'`)<>\\]+/g)].map((m) => m[0]));
  const unexpected = [...urls].filter((u) => !ALLOWED.some((r) => r.test(u)));
  if (unexpected.length) console.warn(`note: URL strings present in the bundle (not loaded at startup): ${unexpected.slice(0, 8).join(', ')}${unexpected.length > 8 ? ' …' : ''}`);
  if (!/<script type="module"[^>]*>[\s\S]{1000,}<\/script>/.test(html) && !/<script[^>]*>[\s\S]{1000,}<\/script>/.test(html)) problems.push('no inline application script found');
  if (!/<style[^>]*>[\s\S]{100,}<\/style>/.test(html)) problems.push('no inline stylesheet found');
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = join(fileURLToPath(new URL('../dist/', import.meta.url)), 'miniature-city-2.html');
  const problems = staticChecks(file);
  if (problems.length) {
    console.error(`✗ static checks failed:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  console.log('✓ static checks passed');
  let browser;
  try {
    browser = resolveBrowserExecutable();
  } catch (err) {
    console.error(`✗ runtime check failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  const shots = process.argv[2] ?? join(dirname(file), '..', 'snapshots');
  const steps = JSON.stringify([
    { wait: 7 },
    { eval: "(() => { const a = window.miniatureCity; if (!a) throw new Error('app did not start'); if (!a.traffic || a.traffic.stats.driving < 10) throw new Error('traffic is not running'); if (!a.pedestrians || a.pedestrians.stats.outdoors < 20) throw new Error('pedestrians are not out'); return { buildings: a.city.buildings.length, vehicles: a.traffic.vehicles.length, driving: a.traffic.stats.driving, pedestriansOut: a.pedestrians.stats.outdoors, ticks: a.sim.tick, calls: a.renderer.webgl.info.render.calls, fatal: document.getElementById('fatal')?.textContent ?? null }; })()" },
    { shot: 'release-day' },
    { eval: "miniatureCity.setHour(22); miniatureCity.setQuality('ultra'); 'ultra'" },
    { wait: 4 },
    { shot: 'release-night-ultra' },
    { eval: "miniatureCity.setQuality('low'); miniatureCity.regenerate('verify-seed', 10, 0.12, 1.2); miniatureCity.city.buildings.length" },
    { wait: 3 },
    { shot: 'release-low' },
    { eval: "(() => { const ext = miniatureCity.renderer.webgl.getContext().getExtension('WEBGL_lose_context'); ext.loseContext(); setTimeout(() => ext.restoreContext(), 800); return 'context loss triggered'; })()" },
    { wait: 3 },
    { eval: "({ lost: miniatureCity.renderer.contextLost, calls: miniatureCity.renderer.webgl.info.render.calls, fatal: document.getElementById('fatal')?.textContent ?? null })" },
    { shot: 'release-after-context-restore' },
  ]);
  const r = spawnSync(
    process.execPath,
    [join(dirname(fileURLToPath(import.meta.url)), 'snapshot.mjs'), pathToFileURL(file).href, shots, '--steps', steps],
    { stdio: 'inherit', env: { ...process.env, CHROME: browser.executable } },
  );
  if (r.error) {
    console.error(`✗ runtime check failed to launch snapshot runner: ${r.error.message}`);
    process.exit(1);
  }
  if (r.status !== 0) {
    console.error('✗ runtime check failed (errors or external requests above)');
    process.exit(1);
  }
  console.log('✓ runtime check passed: loaded from file://, no network requests, no errors');
}
