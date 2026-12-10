#!/usr/bin/env node
/**
 * Headless-Chrome smoke test and screenshot tool (no dependencies; uses the
 * Chrome DevTools Protocol over Node's built-in WebSocket).
 *
 *   node scripts/snapshot.mjs <url> <outDir> [--steps '<json>'] [--size 1600x1000] [--uncapped]
 *
 * --uncapped turns off vsync and the frame-rate limit (for benchmarks).
 * Each step is { "wait": seconds } | { "eval": "js" } | { "shot": "name" }.
 * Prints console messages, page errors and failed/non-local network requests,
 * and exits non-zero if the page threw an uncaught error.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [url, outDir = 'snapshots', ...rest] = process.argv.slice(2);
if (!url) {
  console.error('usage: snapshot.mjs <url> <outDir> [--steps json] [--size WxH]');
  process.exit(2);
}
const opt = (name, def) => {
  const i = rest.indexOf(name);
  return i >= 0 ? rest[i + 1] : def;
};
const [W, H] = opt('--size', '1600x1000').split('x').map(Number);
const steps = JSON.parse(opt('--steps', '[{"wait":6},{"shot":"default"}]'));
mkdirSync(outDir, { recursive: true });

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), 'mc2-chrome-'));
const chrome = spawn(CHROME, [
  '--headless=new',
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`,
  `--window-size=${W},${H}`,
  '--no-first-run',
  '--no-default-browser-check',
  ...(rest.includes('--uncapped') ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  '--enable-precise-memory-info',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--use-angle=metal',
  '--allow-file-access-from-files',
  'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let id = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const msg = { id: ++id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    pending.set(msg.id, { resolve, reject });
    ws.send(JSON.stringify(msg));
  });

let errors = 0;
const external = new Set();
try {
  let ver;
  for (let i = 0; i < 50 && !ver; i++) {
    await sleep(200);
    ver = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => null);
  }
  if (!ver) throw new Error('Chrome did not start');
  ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.onopen = r;
    ws.onerror = j;
  });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled') {
      const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
      console.log(`[console.${m.params.type}] ${text}`);
      if (m.params.type === 'error') errors++;
    } else if (m.method === 'Runtime.exceptionThrown') {
      errors++;
      console.log(`[exception] ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
    } else if (m.method === 'Network.requestWillBeSent') {
      const u = m.params.request.url;
      if (!/^(data:|blob:|file:|about:|http:\/\/localhost|http:\/\/127\.0\.0\.1)/.test(u)) external.add(u);
    } else if (m.method === 'Network.loadingFailed') {
      console.log(`[network failed] ${m.params.errorText} ${m.params.type ?? ''}`);
    }
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const s = (method, params) => send(method, params, sessionId);
  await s('Runtime.enable');
  await s('Network.enable');
  await s('Page.enable');
  await s('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await s('Page.navigate', { url });
  for (const step of steps) {
    if (step.wait) await sleep(step.wait * 1000);
    if (step.eval) {
      const r = await s('Runtime.evaluate', { expression: step.eval, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) {
        errors++;
        console.log(`[eval error] ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      } else console.log(`[eval] ${JSON.stringify(r.result.value)}`);
    }
    if (step.shot) {
      const { data } = await s('Page.captureScreenshot', { format: 'png' });
      const file = join(outDir, `${step.shot}.png`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      console.log(`[shot] ${file}`);
    }
  }
} catch (e) {
  console.error(e);
  errors++;
} finally {
  if (external.size) console.log(`[external requests] ${[...external].join(', ')}`);
  ws?.close();
  chrome.kill();
}
process.exit(errors || external.size ? 1 : 0);
