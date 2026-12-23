import { execFile, spawn } from "node:child_process";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Dev launcher: API (tsx watch) + web (vite) as child process trees.
 *
 * - Windows: `npx` is `npx.cmd`, which Node refuses to spawn without a shell
 *   (EINVAL since the CVE-2024-27980 fix), so use the .cmd shim via shell.
 *   Arguments are static literals, never user input.
 * - POSIX: children are detached into their own process groups so a signal
 *   can be forwarded to the whole tree (npx -> tsx watch -> server,
 *   npx -> vite) with kill(-pid), not just the npx wrapper.
 * - Windows tree kill: `taskkill /PID <pid> /T`, escalating to `/F`.
 * - Exit code: a child's exit code (or 128+signal) becomes this process's;
 *   SIGINT/SIGTERM to the launcher is forwarded, then we exit 130/143 once
 *   both trees are down. SIGKILL escalation after a grace period.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const isWindows = process.platform === "win32";
const GRACE_MS = 5000;

function launch(args, cwd) {
  return spawn(isWindows ? "npx.cmd" : "npx", args, {
    stdio: "inherit",
    cwd,
    shell: isWindows,
    detached: !isWindows,
  });
}

const procs = [
  launch(["tsx", "watch", "apps/server/src/index.ts"], root),
  launch(["vite", "--port", "5173"], join(root, "apps/web")),
];

let shuttingDown = false;
let finalCode = 0;
let exited = 0;
let killTimer = null;

function killTree(proc, signal, force = false) {
  if (proc.exitCode !== null || proc.signalCode !== null || !proc.pid) return;
  if (isWindows) {
    const args = ["/PID", String(proc.pid), "/T", ...(force ? ["/F"] : [])];
    execFile("taskkill", args, () => undefined);
    return;
  }
  try {
    // Negative pid: the child's whole process group, grandchildren included.
    process.kill(-proc.pid, force ? "SIGKILL" : signal);
  } catch {
    try {
      proc.kill(force ? "SIGKILL" : signal);
    } catch {
      // Already gone.
    }
  }
}

function stopAll(signal) {
  for (const proc of procs) killTree(proc, signal);
  if (killTimer) return;
  killTimer = setTimeout(() => {
    for (const proc of procs) killTree(proc, "SIGKILL", true);
  }, GRACE_MS);
  killTimer.unref();
}

function beginShutdown(code, signal) {
  if (!shuttingDown) {
    shuttingDown = true;
    finalCode = code;
    stopAll(signal);
  }
  if (exited >= procs.length) process.exit(finalCode);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    beginShutdown(128 + (constants.signals[signal] ?? 0), signal);
  });
}

for (const proc of procs) {
  proc.on("error", (err) => {
    console.error(`Fharentic dev: failed to start a child process: ${err.message}`);
    exited++;
    beginShutdown(1, "SIGTERM");
  });
  proc.on("exit", (code, signal) => {
    exited++;
    if (shuttingDown) {
      if (exited >= procs.length) process.exit(finalCode);
      return;
    }
    // A dev server dying on its own takes the other one down with it, and
    // its exit status is propagated instead of being masked as success.
    const childCode = code ?? 128 + (signal ? (constants.signals[signal] ?? 0) : 0);
    beginShutdown(childCode, "SIGTERM");
  });
}

console.log("Fharentic dev: web http://localhost:5173  api http://localhost:8787");
