/** Where a command writes: injectable so the CLI runs in-process in tests. */
export interface Io {
  out(text: string): void;
  err(text: string): void;
  readonly cwd: string;
}
