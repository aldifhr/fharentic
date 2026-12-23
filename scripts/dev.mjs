import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const procs = [
  spawn("npx", ["tsx", "watch", "apps/server/src/index.ts"], { stdio: "inherit", cwd: root }),
  spawn("npx", ["vite", "--port", "5173"], { stdio: "inherit", cwd: join(root, "apps/web") }),
];
const stop = () => {
  for (const p of procs) p.kill("SIGTERM");
};
process.on("SIGINT", () => {
  stop();
  process.exit(0);
});
process.on("SIGTERM", () => {
  stop();
  process.exit(0);
});
for (const p of procs) {
  p.on("exit", (c) => {
    if (c) {
      stop();
      process.exit(c);
    }
  });
}
console.log("Fharentic dev: web http://localhost:5173  api http://localhost:8787");
