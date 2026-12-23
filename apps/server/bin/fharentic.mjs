#!/usr/bin/env node
// fharentic CLI entry: registers the tsx loader, then runs src/cli.ts.
import { register } from "tsx/esm/api";

register();
const { runCli } = await import("../src/cli.ts");
process.exitCode = await runCli(process.argv.slice(2), {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  cwd: process.env.FHARENTIC_PROJECT_DIR ?? process.cwd(),
  env: process.env,
});
