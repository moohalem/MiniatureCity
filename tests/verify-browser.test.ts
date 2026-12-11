import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BrowserNotFoundError,
  buildChromeArgs,
  isExecutableFile,
  resolveBrowserExecutable,
} from '../scripts/browser.mjs';

const ROOT_DIR = resolve(import.meta.dirname, '..');
const SNAPSHOT_SCRIPT = join(ROOT_DIR, 'scripts', 'snapshot.mjs');
const VERIFY_SCRIPT = join(ROOT_DIR, 'scripts', 'verify-dist.mjs');

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('resolveBrowserExecutable', () => {
  it('prefers explicit CHROME env var over CHROME_PATH, CHROME_BIN, and auto-discovery', () => {
    const allowed = new Set(['/custom/chrome', '/other/chrome', '/usr/bin/google-chrome']);
    const res = resolveBrowserExecutable({
      platform: 'linux',
      env: {
        CHROME: '/custom/chrome',
        CHROME_PATH: '/other/chrome',
        PATH: '/usr/bin',
      },
      isExecutable: (p) => allowed.has(p),
    });
    expect(res.executable).toBe('/custom/chrome');
    expect(res.source).toBe('env:CHROME');
  });

  it('supports CHROME_PATH and CHROME_BIN fallbacks and ignores blank env vars', () => {
    const allowed = new Set(['/opt/my-chromium/chrome']);
    const res = resolveBrowserExecutable({
      platform: 'linux',
      env: {
        CHROME: '   ',
        CHROME_PATH: '',
        CHROME_BIN: '/opt/my-chromium/chrome',
        PATH: '',
      },
      isExecutable: (p) => allowed.has(p),
    });
    expect(res.executable).toBe('/opt/my-chromium/chrome');
    expect(res.source).toBe('env:CHROME_BIN');
  });

  it('resolves bare command names provided via CHROME on PATH', () => {
    const allowed = new Set(['/usr/local/bin/chromium-browser']);
    const res = resolveBrowserExecutable({
      platform: 'linux',
      env: {
        CHROME: 'chromium-browser',
        PATH: '/usr/bin:/usr/local/bin',
      },
      isExecutable: (p) => allowed.has(p),
    });
    expect(res.executable).toBe('/usr/local/bin/chromium-browser');
    expect(res.source).toBe('env:CHROME');
  });

  it('fails clearly instead of falling back when configured CHROME path is invalid', () => {
    const allowed = new Set(['/usr/bin/google-chrome']);
    expect(() =>
      resolveBrowserExecutable({
        platform: 'linux',
        env: {
          CHROME: '/does/not/exist/chrome',
          PATH: '/usr/bin',
        },
        isExecutable: (p) => allowed.has(p),
      }),
    ).toThrowError(BrowserNotFoundError);

    try {
      resolveBrowserExecutable({
        platform: 'linux',
        env: { CHROME: '/does/not/exist/chrome', PATH: '/usr/bin' },
        isExecutable: (p) => allowed.has(p),
      });
    } catch (err) {
      expect(err).toBeInstanceOf(BrowserNotFoundError);
      expect((err as BrowserNotFoundError).code).toBe('ERR_BROWSER_NOT_FOUND');
      expect((err as Error).message).toContain('CHROME');
      expect((err as Error).message).toContain('/does/not/exist/chrome');
    }
  });

  it('discovers Ubuntu/Linux browsers on PATH in priority order (google-chrome, google-chrome-stable, chromium, chromium-browser)', () => {
    const cases: Array<{ present: string[]; expected: string }> = [
      {
        present: ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'],
        expected: '/usr/bin/google-chrome',
      },
      {
        present: ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/google-chrome-stable'],
        expected: '/usr/bin/google-chrome-stable',
      },
      {
        present: ['/usr/bin/chromium-browser', '/snap/bin/chromium'],
        expected: '/snap/bin/chromium',
      },
      {
        present: ['/usr/bin/chromium-browser'],
        expected: '/usr/bin/chromium-browser',
      },
    ];

    for (const { present, expected } of cases) {
      const allowed = new Set(present);
      const res = resolveBrowserExecutable({
        platform: 'linux',
        env: { PATH: '/usr/local/bin:/usr/bin:/snap/bin' },
        isExecutable: (p) => allowed.has(p),
      });
      expect(res.executable).toBe(expected);
      expect(res.source).toBe('discovered:linux');
    }
  });

  it('falls back to well-known Ubuntu/Linux paths even when PATH is empty', () => {
    for (const fallbackPath of [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/snap/bin/chromium',
      '/opt/google/chrome/chrome',
    ]) {
      const allowed = new Set([fallbackPath]);
      const res = resolveBrowserExecutable({
        platform: 'linux',
        env: { PATH: '' },
        isExecutable: (p) => allowed.has(p),
      });
      expect(res.executable).toBe(fallbackPath);
    }
  });

  it('preserves macOS default app bundle path and falls back to Chromium or PATH', () => {
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const macHomeChrome = '/Users/alice/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

    expect(
      resolveBrowserExecutable({
        platform: 'darwin',
        env: { HOME: '/Users/alice', PATH: '/usr/local/bin' },
        isExecutable: (p) => p === macChrome || p === '/usr/local/bin/chromium',
      }).executable,
    ).toBe(macChrome);

    expect(
      resolveBrowserExecutable({
        platform: 'darwin',
        env: { HOME: '/Users/alice', PATH: '' },
        isExecutable: (p) => p === macHomeChrome,
      }).executable,
    ).toBe(macHomeChrome);

    expect(
      resolveBrowserExecutable({
        platform: 'darwin',
        env: { HOME: '/Users/alice', PATH: '/opt/homebrew/bin' },
        isExecutable: (p) => p === '/opt/homebrew/bin/chromium',
      }).executable,
    ).toBe('/opt/homebrew/bin/chromium');
  });

  it('throws an actionable BrowserNotFoundError when no supported browser is found', () => {
    for (const platform of ['linux', 'darwin'] as const) {
      let caught: unknown;
      try {
        resolveBrowserExecutable({
          platform,
          env: { PATH: '/usr/bin' },
          isExecutable: () => false,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(BrowserNotFoundError);
      const err = caught as BrowserNotFoundError;
      expect(err.code).toBe('ERR_BROWSER_NOT_FOUND');
      expect(err.message).toContain('Could not find a supported Chrome or Chromium executable');
      expect(err.message).toContain('CHROME');
      expect(err.checked.length).toBeGreaterThan(0);
    }
  });
});

describe('isExecutableFile', () => {
  it('distinguishes executable files and symlinks from non-executable files and directories', () => {
    const dir = makeTempDir('mc2-browser-test-');
    const nonExec = join(dir, 'plain.txt');
    const execFile = join(dir, 'fake-chrome');
    const linkFile = join(dir, 'fake-chrome-link');

    writeFileSync(nonExec, '#!/bin/sh\nexit 0\n');
    chmodSync(nonExec, 0o644);

    writeFileSync(execFile, '#!/bin/sh\nexit 0\n');
    chmodSync(execFile, 0o755);

    symlinkSync(execFile, linkFile);

    expect(isExecutableFile(dir, 'linux')).toBe(false);
    expect(isExecutableFile(join(dir, 'missing'), 'linux')).toBe(false);
    expect(isExecutableFile(nonExec, 'linux')).toBe(false);
    expect(isExecutableFile(execFile, 'linux')).toBe(true);
    expect(isExecutableFile(linkFile, 'linux')).toBe(true);
  });
});

describe('buildChromeArgs', () => {
  it('preserves existing headless flags and scopes --use-angle=metal to macOS', () => {
    const common = { port: 9444, profileDir: '/tmp/profile', width: 1600, height: 1000 };

    const macArgs = buildChromeArgs({ ...common, platform: 'darwin' });
    expect(macArgs).toContain('--headless=new');
    expect(macArgs).toContain('--remote-debugging-port=9444');
    expect(macArgs).toContain('--user-data-dir=/tmp/profile');
    expect(macArgs).toContain('--window-size=1600,1000');
    expect(macArgs).toContain('--no-first-run');
    expect(macArgs).toContain('--no-default-browser-check');
    expect(macArgs).toContain('--enable-precise-memory-info');
    expect(macArgs).toContain('--enable-unsafe-swiftshader');
    expect(macArgs).toContain('--ignore-gpu-blocklist');
    expect(macArgs).toContain('--use-angle=metal');
    expect(macArgs).toContain('--allow-file-access-from-files');
    expect(macArgs.at(-1)).toBe('about:blank');

    const linuxArgs = buildChromeArgs({ ...common, platform: 'linux', uncapped: true });
    expect(linuxArgs).toContain('--headless=new');
    expect(linuxArgs).toContain('--enable-unsafe-swiftshader');
    expect(linuxArgs).toContain('--ignore-gpu-blocklist');
    expect(linuxArgs).toContain('--allow-file-access-from-files');
    expect(linuxArgs).toContain('--disable-gpu-vsync');
    expect(linuxArgs).toContain('--disable-frame-rate-limit');
    expect(linuxArgs).not.toContain('--use-angle=metal');
    expect(linuxArgs.at(-1)).toBe('about:blank');
  });
});

describe('snapshot.mjs and verify-dist.mjs error handling', () => {
  it('reports a clean error without unhandled ENOENT when configured CHROME does not exist', () => {
    const outDir = makeTempDir('mc2-snap-missing-');
    const res = spawnSync(
      process.execPath,
      [SNAPSHOT_SCRIPT, 'about:blank', outDir, '--steps', '[]'],
      {
        encoding: 'utf8',
        env: { ...process.env, CHROME: '/nonexistent/path/to/chrome', CHROME_PATH: '', CHROME_BIN: '' },
      },
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Configured browser executable from CHROME');
    expect(res.stderr).not.toContain("Unhandled 'error' event");
  });

  it('handles child-process spawn error events cleanly (e.g. broken executable interpreter)', () => {
    const dir = makeTempDir('mc2-snap-spawn-err-');
    const brokenBin = join(dir, 'broken-chrome');
    writeFileSync(brokenBin, '#!/nonexistent/interpreter/for-mc2-test\n');
    chmodSync(brokenBin, 0o755);

    const res = spawnSync(
      process.execPath,
      [SNAPSHOT_SCRIPT, 'about:blank', join(dir, 'shots'), '--steps', '[]'],
      {
        encoding: 'utf8',
        env: { ...process.env, CHROME: brokenBin, CHROME_PATH: '', CHROME_BIN: '' },
      },
    );
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('Failed to launch browser');
    expect(res.stderr).not.toContain("Unhandled 'error' event");
  });

  it('handles immediate browser exit with stderr diagnostics instead of hanging', () => {
    const dir = makeTempDir('mc2-snap-exit-');
    const failingBin = join(dir, 'exiting-chrome');
    writeFileSync(failingBin, '#!/bin/sh\necho "simulated chrome startup failure" >&2\nexit 42\n');
    chmodSync(failingBin, 0o755);

    const started = Date.now();
    const res = spawnSync(
      process.execPath,
      [SNAPSHOT_SCRIPT, 'about:blank', join(dir, 'shots'), '--steps', '[]'],
      {
        encoding: 'utf8',
        env: { ...process.env, CHROME: failingBin, CHROME_PATH: '', CHROME_BIN: '' },
      },
    );
    expect(Date.now() - started).toBeLessThan(5000);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('exited before DevTools became ready (code=42');
    expect(res.stderr).toContain('simulated chrome startup failure');
  });

  it('verify-dist.mjs reports a clear error after static checks when browser is missing', () => {
    const distFile = join(ROOT_DIR, 'dist', 'miniature-city-2.html');
    if (!existsSync(distFile)) return;

    const outDir = makeTempDir('mc2-verify-missing-');
    const res = spawnSync(process.execPath, [VERIFY_SCRIPT, outDir], {
      encoding: 'utf8',
      env: { ...process.env, CHROME: '/nonexistent/path/to/chrome', CHROME_PATH: '', CHROME_BIN: '' },
    });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('static checks passed');
    expect(res.stderr).toContain('runtime check failed:');
    expect(res.stderr).toContain('CHROME');
    expect(res.stderr).not.toContain("Unhandled 'error' event");
  });

  it('verify-dist.mjs passes discovered/configured browser and platform-appropriate headless flags to snapshot.mjs', () => {
    const distFile = join(ROOT_DIR, 'dist', 'miniature-city-2.html');
    if (!existsSync(distFile)) return;

    const dir = makeTempDir('mc2-verify-flags-');
    const argsLog = join(dir, 'args.txt');
    const fakeBrowser = join(dir, 'google-chrome');
    writeFileSync(
      fakeBrowser,
      `#!/bin/sh\nprintf '%s\\n' "$@" > "${argsLog}"\necho "stub browser invoked" >&2\nexit 1\n`,
    );
    chmodSync(fakeBrowser, 0o755);

    const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${dir}:${process.env.PATH ?? ''}` };
    delete env.CHROME;
    delete env.CHROME_PATH;
    delete env.CHROME_BIN;
    // On macOS, /Applications/Google Chrome.app takes precedence over PATH, so pass CHROME explicitly there.
    if (process.platform !== 'linux') env.CHROME = fakeBrowser;

    const res = spawnSync(process.execPath, [VERIFY_SCRIPT, join(dir, 'shots')], {
      encoding: 'utf8',
      env,
    });
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('static checks passed');
    expect(res.stderr).toContain('stub browser invoked');
    expect(res.stderr).not.toContain("Unhandled 'error' event");

    const receivedArgs = readFileSync(argsLog, 'utf8').trim().split('\n');
    expect(receivedArgs).toContain('--headless=new');
    expect(receivedArgs).toContain('--enable-precise-memory-info');
    expect(receivedArgs).toContain('--enable-unsafe-swiftshader');
    expect(receivedArgs).toContain('--ignore-gpu-blocklist');
    expect(receivedArgs).toContain('--allow-file-access-from-files');
    if (process.platform === 'darwin') {
      expect(receivedArgs).toContain('--use-angle=metal');
    } else {
      expect(receivedArgs).not.toContain('--use-angle=metal');
    }
    expect(receivedArgs.at(-1)).toBe('about:blank');
  });
});
