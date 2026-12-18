/** A command-line usage problem: bad or missing arguments, unreadable input files (exit code 2). */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}
