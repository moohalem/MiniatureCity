// Vite build of the Chrome determinism harness page and toy worker (T8.2). Workspace packages
// resolve to their TypeScript sources ("source" export condition). Output: dist/app.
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
