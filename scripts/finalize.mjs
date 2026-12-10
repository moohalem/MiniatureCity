#!/usr/bin/env node
/**
 * Post-build step: rename Vite's single-file output to miniature-city-2.html,
 * remove anything else from dist/, and run static standalone checks.
 */
import { readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { staticChecks } from './verify-dist.mjs';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const out = join(dist, 'miniature-city-2.html');
renameSync(join(dist, 'index.html'), out);
for (const f of readdirSync(dist)) if (f !== 'miniature-city-2.html') rmSync(join(dist, f), { recursive: true, force: true });
const problems = staticChecks(out);
const kb = (statSync(out).size / 1024).toFixed(0);
if (problems.length) {
  console.error(`✗ ${out} (${kb} KiB) failed standalone checks:\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
console.log(`✓ ${out} (${kb} KiB) — single file, no external references`);
