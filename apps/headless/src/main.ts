#!/usr/bin/env node
/** Node entry for the `cityscape` CLI. */
import { main } from './cli.js';

process.exitCode = await main(process.argv.slice(2), {
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
  cwd: process.cwd(),
});
