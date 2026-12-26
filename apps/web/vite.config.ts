// Vite build of the page (D-24). Workspace packages resolve to their TypeScript
// sources ("source" export condition), as in Vitest. Output: dist/app (tsc writes dist/tsc).
import { fileURLToPath } from 'node:url';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  resolve: { conditions: ['source', ...defaultClientConditions] },
  worker: { format: 'es' },
  build: { outDir: 'dist/app', emptyOutDir: true, target: 'es2023', sourcemap: true, rolldownOptions: { input: ['index.html', 'measure.html'].map((page) => fileURLToPath(new URL(page, import.meta.url))) }, chunkSizeWarningLimit: 1000 },
  logLevel: 'warn',
});
