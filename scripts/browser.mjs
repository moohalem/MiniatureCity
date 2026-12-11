import { accessSync, constants, statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

export const BROWSER_ENV_VARS = ['CHROME', 'CHROME_PATH', 'CHROME_BIN'];

const UNIX_COMMANDS = [
  'google-chrome',
  'google-chrome-stable',
  'chromium',
  'chromium-browser',
];

const LINUX_FALLBACK_PATHS = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/opt/google/chrome/chrome',
  '/opt/google/chrome/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  '/usr/local/bin/google-chrome',
  '/usr/local/bin/chromium',
];

const WINDOWS_COMMANDS = [
  'chrome.exe',
  'chrome',
  'chromium.exe',
  'chromium',
  'google-chrome',
];

export class BrowserNotFoundError extends Error {
  constructor(message, { checked = [], platform = process.platform } = {}) {
    super(message);
    this.name = 'BrowserNotFoundError';
    this.code = 'ERR_BROWSER_NOT_FOUND';
    this.checked = checked;
    this.platform = platform;
  }
}

export function isExecutableFile(filePath, platform = process.platform) {
  if (!filePath) return false;
  try {
    if (!statSync(filePath).isFile()) return false;
    accessSync(filePath, platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function isPathLike(value) {
  return value.includes('/') || value.includes('\\') || value.startsWith('.');
}

export function findInPath(command, pathValue, platform = process.platform, isExec = isExecutableFile) {
  if (!command || !pathValue) return null;
  const sep = platform === 'win32' ? ';' : ':';
  const joinPath = platform === 'win32' ? win32.join : posix.join;
  for (const rawDir of pathValue.split(sep)) {
    const dir = rawDir.trim();
    if (!dir) continue;
    const candidate = joinPath(dir, command);
    if (isExec(candidate, platform)) return candidate;
  }
  return null;
}

export function getBrowserCandidates(platform = process.platform, env = process.env) {
  if (platform === 'darwin') {
    const paths = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
    if (env.HOME) {
      paths.push(
        posix.join(env.HOME, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
        posix.join(env.HOME, 'Applications', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      );
    }
    return [
      ...paths.map((value) => ({ kind: 'path', value })),
      ...UNIX_COMMANDS.map((value) => ({ kind: 'command', value })),
    ];
  }

  if (platform === 'linux') {
    return [
      ...UNIX_COMMANDS.map((value) => ({ kind: 'command', value })),
      ...LINUX_FALLBACK_PATHS.map((value) => ({ kind: 'path', value })),
    ];
  }

  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    const paths = [];
    for (const root of roots) {
      paths.push(
        win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        win32.join(root, 'Chromium', 'Application', 'chrome.exe'),
      );
    }
    return [
      ...paths.map((value) => ({ kind: 'path', value })),
      ...WINDOWS_COMMANDS.map((value) => ({ kind: 'command', value })),
    ];
  }

  return UNIX_COMMANDS.map((value) => ({ kind: 'command', value }));
}

function platformInstallHint(platform) {
  if (platform === 'linux') {
    return 'Install Google Chrome or Chromium (for example `google-chrome`, `google-chrome-stable`, `chromium`, or `chromium-browser`), or set CHROME=/path/to/chrome.';
  }
  if (platform === 'darwin') {
    return 'Install Google Chrome or Chromium in /Applications, or set CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome".';
  }
  return 'Install Google Chrome or Chromium, or set CHROME=/path/to/chrome.';
}

export function resolveBrowserExecutable(options = {}) {
  const {
    env = process.env,
    platform = process.platform,
    isExecutable = (filePath) => isExecutableFile(filePath, platform),
  } = options;
  const pathValue = env.PATH ?? env.Path ?? '';

  for (const varName of BROWSER_ENV_VARS) {
    const raw = env[varName];
    if (typeof raw !== 'string') continue;
    const configured = raw.trim();
    if (!configured) continue;

    if (isPathLike(configured)) {
      if (isExecutable(configured, platform)) {
        return { executable: configured, source: `env:${varName}`, checked: [configured] };
      }
      throw new BrowserNotFoundError(
        `Configured browser executable from ${varName} ("${configured}") was not found or is not executable.\n` +
          `Fix the path in ${varName} or unset ${varName} to allow automatic Chrome/Chromium discovery.`,
        { checked: [configured], platform },
      );
    }

    const resolved = findInPath(configured, pathValue, platform, isExecutable);
    if (resolved) {
      return { executable: resolved, source: `env:${varName}`, checked: [configured] };
    }
    throw new BrowserNotFoundError(
      `Configured browser command from ${varName} ("${configured}") was not found on PATH.\n` +
        `Install "${configured}", set ${varName} to an absolute executable path, or unset ${varName} to allow automatic discovery.`,
      { checked: [configured], platform },
    );
  }

  const candidates = getBrowserCandidates(platform, env);
  const checked = [];
  for (const candidate of candidates) {
    checked.push(candidate.value);
    if (candidate.kind === 'path') {
      if (isExecutable(candidate.value, platform)) {
        return { executable: candidate.value, source: `discovered:${platform}`, checked };
      }
    } else {
      const resolved = findInPath(candidate.value, pathValue, platform, isExecutable);
      if (resolved) {
        return { executable: resolved, source: `discovered:${platform}`, checked };
      }
    }
  }

  throw new BrowserNotFoundError(
    `Could not find a supported Chrome or Chromium executable on ${platform}.\n` +
      `Checked environment variables: ${BROWSER_ENV_VARS.join(', ')}\n` +
      `Checked commands/paths: ${checked.join(', ')}\n` +
      platformInstallHint(platform),
    { checked, platform },
  );
}

export function buildChromeArgs({
  port,
  profileDir,
  width,
  height,
  uncapped = false,
  platform = process.platform,
}) {
  return [
    '--headless=new',
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    `--window-size=${width},${height}`,
    '--no-first-run',
    '--no-default-browser-check',
    ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
    '--enable-precise-memory-info',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    ...(platform === 'darwin' ? ['--use-angle=metal'] : []),
    '--allow-file-access-from-files',
    'about:blank',
  ];
}
