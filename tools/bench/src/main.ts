#!/usr/bin/env node
/** Node entry of `cityscape-bench`. */
import { main } from './cli.js';

const code = await main(process.argv.slice(2), {
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
  cwd: process.cwd(),
});
process.exitCode = code;
