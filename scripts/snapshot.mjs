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
import { fileURLToPath } from 'node:url';
import { BrowserNotFoundError, buildChromeArgs, resolveBrowserExecutable } from './browser.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_STDERR_CHARS = 4096;

export function spawnBrowser(executable, args) {
  const proc = spawn(executable, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let spawnError = null;
  let exitInfo = null;
  let stderrTail = '';

  proc.on('error', (err) => {
    spawnError = err;
  });
  proc.on('exit', (code, signal) => {
    exitInfo = { code, signal };
  });
  proc.stderr?.on('data', (chunk) => {
    stderrTail += chunk.toString('utf8');
    if (stderrTail.length > MAX_STDERR_CHARS) {
      stderrTail = stderrTail.slice(-MAX_STDERR_CHARS);
    }
  });

  return {
    proc,
    getSpawnError: () => spawnError,
    getExitInfo: () => exitInfo,
    getStderr: () => stderrTail.trim(),
    stop() {
      if (!spawnError && proc.exitCode === null && proc.signalCode === null && !proc.killed) {
        try {
          proc.kill();
        } catch {
          // ignore cleanup errors
        }
      }
    },
  };
}

export async function waitForDevTools(port, browserProc, executable, { attempts = 50, intervalMs = 200 } = {}) {
  const checkFailure = () => {
    const spawnError = browserProc.getSpawnError();
    if (spawnError) {
      throw new Error(`Failed to launch browser "${executable}": ${spawnError.message}`);
    }
    const exitInfo = browserProc.getExitInfo();
    if (exitInfo) {
      const detail = browserProc.getStderr();
      throw new Error(
        `Browser "${executable}" exited before DevTools became ready (code=${exitInfo.code}, signal=${exitInfo.signal})` +
          (detail ? `\n${detail}` : ''),
      );
    }
  };

  let ver = null;
  for (let i = 0; i < attempts && !ver; i++) {
    checkFailure();
    await sleep(intervalMs);
    checkFailure();
    ver = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => null);
  }
  if (!ver) {
    checkFailure();
    const detail = browserProc.getStderr();
    throw new Error(`Chrome did not start${detail ? `\n${detail}` : ''}`);
  }
  return ver;
}

async function main() {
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

  let browser;
  try {
    browser = resolveBrowserExecutable();
  } catch (err) {
    console.error(err instanceof BrowserNotFoundError ? err.message : err);
    process.exit(1);
  }

  mkdirSync(outDir, { recursive: true });

  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = mkdtempSync(join(tmpdir(), 'mc2-chrome-'));
  const chromeArgs = buildChromeArgs({
    port,
    profileDir: profile,
    width: W,
    height: H,
    uncapped: rest.includes('--uncapped'),
  });
  const chrome = spawnBrowser(browser.executable, chromeArgs);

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
    const ver = await waitForDevTools(port, chrome, browser.executable);
    ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((r, j) => {
      ws.onopen = r;
      ws.onerror = j;
    });
    ws.onclose = () => {
      for (const p of pending.values()) p.reject(new Error('DevTools WebSocket closed unexpectedly'));
      pending.clear();
    };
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
    console.error(e instanceof Error ? e.message : e);
    errors++;
  } finally {
    if (external.size) console.log(`[external requests] ${[...external].join(', ')}`);
    ws?.close();
    chrome.stop();
  }
  process.exit(errors || external.size ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
