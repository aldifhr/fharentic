import { spawn } from "node:child_process";
const procs = [
  spawn("npx", ["tsx", "watch", "server/index.ts"], { stdio: "inherit" }),
  spawn("npx", ["vite", "--port", "5173"], { stdio: "inherit" }),
];
const stop = () => procs.forEach((p) => p.kill("SIGTERM"));
process.on("SIGINT", () => { stop(); process.exit(0); });
process.on("SIGTERM", () => { stop(); process.exit(0); });
procs.forEach((p) => p.on("exit", (c) => { if (c) { stop(); process.exit(c); } }));
console.log("Fharentic dev: web http://localhost:5173  api http://localhost:8787");
