// Vite build of the Phase 0 browser shell (D-24). Workspace packages resolve to their TypeScript
// sources ("source" export condition), as in Vitest. Output: dist/app (tsc writes dist/tsc).
import { fileURLToPath } from 'node:url';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  resolve: { conditions: ['source', ...defaultClientConditions] },
  worker: { format: 'es' },
  build: { outDir: 'dist/app', emptyOutDir: true, target: 'es2023', sourcemap: true },
  logLevel: 'warn',
});
