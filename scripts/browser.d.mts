export declare const BROWSER_ENV_VARS: readonly string[];

export interface BrowserCandidate {
  kind: 'path' | 'command';
  value: string;
}

export interface BrowserResolution {
  executable: string;
  source: string;
  checked: string[];
}

export interface ResolveBrowserOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  isExecutable?: (filePath: string, platform?: NodeJS.Platform) => boolean;
}

export interface BuildChromeArgsOptions {
  port: number;
  profileDir: string;
  width: number;
  height: number;
  uncapped?: boolean;
  platform?: NodeJS.Platform;
}

export declare class BrowserNotFoundError extends Error {
  code: 'ERR_BROWSER_NOT_FOUND';
  checked: string[];
  platform: string;
  constructor(message: string, options?: { checked?: string[]; platform?: string });
}

export declare function isExecutableFile(filePath: string, platform?: NodeJS.Platform): boolean;

export declare function findInPath(
  command: string,
  pathValue: string,
  platform?: NodeJS.Platform,
  isExec?: (filePath: string, platform?: NodeJS.Platform) => boolean,
): string | null;

export declare function getBrowserCandidates(
  platform?: NodeJS.Platform,
  env?: Record<string, string | undefined>,
): BrowserCandidate[];

export declare function resolveBrowserExecutable(options?: ResolveBrowserOptions): BrowserResolution;

export declare function buildChromeArgs(options: BuildChromeArgsOptions): string[];
