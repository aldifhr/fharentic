import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import {
  changedFilesFromDiff,
  classifyFinding,
  gitChangedFiles,
  junitXml,
  selectTests,
} from "./analysis.js";
import { findChromiumExecutable } from "./real-run.js";
import { loadSuite } from "./test-service.js";
import { runYamlTests } from "./yaml-runner.js";
import { loadConfig, resolveEnv } from "./yaml-test.js";

/**
 * fharentic CLI. Core commands (init/list/lint/run/doctor/ai select/
 * snapshot/mcp) work standalone against the project directory; session and
 * results commands talk to the local API (FHARENTIC_API_URL, default
 * http://127.0.0.1:8787) and say so plainly when it is not running.
 */

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
  cwd: string;
  env: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
}

const apiBase = (io: CliIo) => io.env.FHARENTIC_API_URL ?? "http://127.0.0.1:8787";

async function api(
  io: CliIo,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: unknown; text: string }> {
  const fetchFn = io.fetchFn ?? fetch;
  let res: Response;
  try {
    res = await fetchFn(`${apiBase(io)}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch {
    throw new Error(
      `local Fharentic API is not reachable at ${apiBase(io)} — start it with \`npm run dev\` or set FHARENTIC_API_URL`,
    );
  }
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // plain text / markdown
  }
  return { status: res.status, json, text };
}

const flag = (args: string[], name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const positional = (args: string[]): string[] =>
  args.filter(
    (a, i) => !a.startsWith("--") && !(i > 0 && (args[i - 1] as string).startsWith("--")),
  );

const EXAMPLE_CONFIG = `fileType: fharentic/config/v1
defaultEnvironment: local
environments:
  local:
    baseUrl: http://127.0.0.1:5173
    variables:
      TEST_USER: qa@example.com
    secrets: [TEST_PASSWORD]
targets:
  smoke:
    environment: local
    labels: [smoke]
    viewport: { width: 1280, height: 720 }
browser:
  headless: true
ai:
  provider: simulated
include: ["tests/**/*.test.yaml"]
exclude: []
`;

const EXAMPLE_TEST = `fileType: fharentic/test/v1
id: example-home
description: Home page loads and shows its heading
labels: [smoke]
steps:
  - checkPageContains: ""
  - assertVisually:
      text: ""
`;

const EXAMPLE_SKILL = `# Example Fharentic skill

Repo runtime skills live in .fharentic/skills/*.md and describe how the
agent should test this project: key flows, test accounts by reference name
(never passwords), areas that must not be touched, and known quirks.
`;

function cmdInit(io: CliIo, args: string[]): number {
  const dir = positional(args)[0] ?? io.cwd;
  const created: string[] = [];
  const writeIfAbsent = (rel: string, content: string) => {
    const file = join(dir, rel);
    if (existsSync(file)) return;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
    created.push(rel);
  };
  writeIfAbsent("fharentic.config.yaml", EXAMPLE_CONFIG);
  writeIfAbsent("tests/example-home.test.yaml", EXAMPLE_TEST);
  writeIfAbsent("modules/.gitkeep", "");
  writeIfAbsent(".fharentic/skills/example.md", EXAMPLE_SKILL);
  io.out(
    created.length
      ? `initialized Fharentic project in ${dir}:\n${created.map((c) => `  ${c}`).join("\n")}`
      : `already initialized in ${dir} (nothing overwritten)`,
  );
  return 0;
}

async function cmdRun(io: CliIo, args: string[]): Promise<number> {
  const projectDir = flag(args, "--project") ?? io.cwd;
  const dataDir = join(projectDir, ".fharentic", "data");
  const suite = loadSuite(projectDir, dataDir);
  if (suite.errors.length) {
    for (const e of suite.errors) io.err(`parse error: ${e.path}: ${e.error}`);
    return 1;
  }
  const ids = positional(args);
  const selected = ids.length ? suite.tests.filter((t) => ids.includes(t.id)) : suite.tests;
  if (!selected.length) {
    io.err(ids.length ? `no tests match: ${ids.join(", ")}` : "no YAML tests found under tests/");
    return 1;
  }
  const config = loadConfig(projectDir);
  const results = [];
  for (const test of selected) {
    const { env, baseUrl } = resolveEnv({
      config,
      environment: flag(args, "--env"),
      testEnv: test.env,
      processEnv: io.env,
    });
    const [result] = await runYamlTests([test], {
      projectDir,
      dataDir,
      modules: suite.modules,
      env,
      baseUrl,
      parallelism: 1,
    });
    if (result) results.push(result);
  }
  const format = flag(args, "--format") ?? "text";
  if (format === "json") io.out(JSON.stringify(results, null, 2));
  else if (format === "junit") {
    io.out(
      junitXml({
        id: "cli",
        startedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        status: results.some((r) => r.status === "failed") ? "failed" : "passed",
        target: flag(args, "--target") ?? null,
        results,
      }),
    );
  } else {
    for (const r of results) {
      io.out(
        `${r.status === "passed" ? "PASS" : r.status.toUpperCase()} ${r.testId} (${r.durationMs}ms)`,
      );
      for (const s of r.steps.filter((x) => x.status !== "passed"))
        io.out(`  ${s.status}: ${s.label} — ${s.detail}`);
      if (r.error && r.status !== "passed") io.out(`  ${r.error}`);
    }
  }
  return results.some((r) => r.status === "failed" || r.status === "blocked") ? 1 : 0;
}

async function cmdSession(io: CliIo, args: string[]): Promise<number> {
  const [sub, ...rest] = args;
  const notAvailable = (what: string) => {
    io.err(`session ${what}: not available yet in the local CLI (no API endpoint); use the web UI`);
    return 1;
  };
  switch (sub) {
    case "start": {
      const brief = rest.join(" ").trim();
      if (!brief) {
        io.err("usage: fharentic session start <brief with optional URL>");
        return 1;
      }
      const res = await api(io, "POST", "/api/sessions", {
        prompt: brief,
        platform: "Web",
        mode: "Explore",
      });
      const s = res.json as { id: string; status: string; runMode?: string };
      io.out(`session ${s.id} (${s.runMode ?? "simulated"}, ${s.status})`);
      return res.status === 201 ? 0 : 1;
    }
    case "send": {
      const [sessionId, ...text] = rest;
      const res = await api(io, "POST", `/api/sessions/${sessionId}/messages`, {
        text: text.join(" "),
      });
      io.out(res.status === 200 ? "sent; run restarted" : res.text);
      return res.status === 200 ? 0 : 1;
    }
    case "read":
    case "status": {
      const res = await api(io, "GET", `/api/sessions/${rest[0]}`);
      if (res.status !== 200) {
        io.err(res.text);
        return 1;
      }
      const s = res.json as {
        id: string;
        title: string;
        status: string;
        summary: string;
        steps: unknown[];
        findings: unknown[];
      };
      io.out(
        `${s.id} [${s.status}] ${s.title}\nsteps: ${s.steps.length}, findings: ${s.findings.length}\n${s.summary}`,
      );
      return 0;
    }
    case "sessions": {
      const res = await api(io, "GET", "/api/sessions");
      for (const s of res.json as { id: string; status: string; title: string }[])
        io.out(`${s.id} [${s.status}] ${s.title}`);
      return 0;
    }
    case "wait": {
      const sessionId = rest[0];
      for (let i = 0; i < 120; i++) {
        const res = await api(io, "GET", `/api/sessions/${sessionId}`);
        const s = res.json as { status: string; summary: string };
        if (s.status !== "running") {
          io.out(`[${s.status}] ${s.summary}`);
          return s.status === "completed" ? 0 : 1;
        }
        await new Promise((r) => setTimeout(r, 2_000));
      }
      io.err("timed out waiting for the session");
      return 1;
    }
    case "bugs": {
      const res = await api(io, "GET", `/api/sessions/${rest[0]}`);
      const s = res.json as {
        findings: {
          severity: string;
          title: string;
          status: string;
          classification?: string;
          reproduction?: string;
        }[];
      };
      for (const f of s.findings)
        io.out(
          `[${f.severity}] ${f.title} (${f.status}, ${f.classification ?? "unclassified"}, ${f.reproduction ?? "unconfirmed"})`,
        );
      if (!s.findings.length) io.out("no findings");
      return 0;
    }
    case "cases": {
      const res = await api(io, "GET", `/api/sessions/${rest[0]}`);
      const s = res.json as { testCases: { status: string; title: string }[] };
      for (const tc of s.testCases) io.out(`[${tc.status}] ${tc.title}`);
      return 0;
    }
    case "report":
    case "download": {
      const res = await api(io, "GET", `/api/sessions/${rest[0]}/report.md`);
      if (sub === "download" && rest[1]) {
        writeFileSync(rest[1], res.text);
        io.out(`report written to ${rest[1]}`);
      } else io.out(res.text);
      return res.status === 200 ? 0 : 1;
    }
    case "secrets": {
      const config = loadConfig(io.cwd);
      const names = Object.values(config?.environments ?? {}).flatMap((e) => e.secrets ?? []);
      io.out(
        names.length
          ? `secret env names referenced by config (values are never printed): ${[...new Set(names)].join(", ")}`
          : "no secrets referenced in fharentic.config.yaml",
      );
      return 0;
    }
    case "stop":
    case "rename":
    case "archive":
    case "upload":
      return notAvailable(sub);
    default:
      io.err(
        "usage: fharentic session start|send|read|status|sessions|wait|bugs|cases|report|download|secrets",
      );
      return 1;
  }
}

/** Minimal MCP server over stdio (JSON-RPC, newline-delimited). */
export async function runMcp(
  io: CliIo,
  input: AsyncIterable<string>,
  write: (line: string) => void,
): Promise<void> {
  const projectDir = io.cwd;
  const tools = [
    {
      name: "list_tests",
      description: "List Fharentic YAML tests in the project",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "run_test",
      description: "Run one YAML test by id",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    {
      name: "list_sessions",
      description: "List sessions from the local Fharentic API",
      inputSchema: { type: "object", properties: {} },
    },
  ];
  const callTool = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const suite = loadSuite(projectDir, join(projectDir, ".fharentic", "data"));
    if (name === "list_tests")
      return JSON.stringify(suite.tests.map((t) => ({ id: t.id, path: t.path, labels: t.labels })));
    if (name === "run_test") {
      const test = suite.tests.find((t) => t.id === args.id);
      if (!test) return `unknown test id: ${String(args.id)}`;
      const config = loadConfig(projectDir);
      const { env, baseUrl } = resolveEnv({ config, testEnv: test.env, processEnv: io.env });
      const [result] = await runYamlTests([test], {
        projectDir,
        dataDir: join(projectDir, ".fharentic", "data"),
        modules: suite.modules,
        env,
        baseUrl,
      });
      return JSON.stringify(result);
    }
    if (name === "list_sessions") {
      const res = await api(io, "GET", "/api/sessions");
      return JSON.stringify(
        (res.json as { id: string; title: string; status: string }[]).map((s) => ({
          id: s.id,
          title: s.title,
          status: s.status,
        })),
      );
    }
    return `unknown tool: ${name}`;
  };
  for await (const line of input) {
    if (!line.trim()) continue;
    let msg: { id?: number; method?: string; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(line) as typeof msg;
    } catch {
      continue;
    }
    const reply = (result: unknown) =>
      write(JSON.stringify({ jsonrpc: "2.0", id: msg.id ?? null, result }));
    if (msg.method === "initialize")
      reply({
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "fharentic", version: "0.2.0" },
      });
    else if (msg.method === "tools/list") reply({ tools });
    else if (msg.method === "tools/call") {
      const params = msg.params ?? {};
      try {
        const text = await callTool(
          String(params.name),
          (params.arguments ?? {}) as Record<string, unknown>,
        );
        reply({ content: [{ type: "text", text }] });
      } catch (e) {
        reply({
          content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }],
          isError: true,
        });
      }
    } else if (msg.id !== undefined) {
      write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32601, message: `method not found: ${msg.method}` },
        }),
      );
    }
  }
}

const HELP = `fharentic — local QA workspace CLI

  init [dir]                 scaffold config, tests/, modules/, .fharentic/skills
  list [--json]              list YAML tests
  lint | check               parse + validate all YAML tests/modules/config
  run [ids...] [--env name] [--format text|json|junit]
  doctor                     node, Chromium, config, API health
  quarantine <id> [--off]    quarantine a YAML test (via local API)
  ai select [--repo path] [--diff file]
  ai classify                classify open findings (heuristic, via local API)
  ai triage [--session id]   grouped findings + proposed YAML diffs (via local API)
  results [--format json|junit] [--run id]
  snapshot [testId]          screenshot a test URL into .fharentic/data/baselines
  mcp                        MCP server over stdio (list_tests/run_test/list_sessions)
  session start|send|read|status|sessions|wait|bugs|cases|report|download|secrets
`;

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [cmd, ...args] = argv;
  try {
    switch (cmd) {
      case "init":
        return cmdInit(io, args);
      case "list": {
        const suite = loadSuite(io.cwd, join(io.cwd, ".fharentic", "data"));
        if (args.includes("--json")) {
          io.out(
            JSON.stringify(
              suite.tests.map((t) => ({
                id: t.id,
                path: t.path,
                labels: t.labels,
                description: t.description,
              })),
              null,
              2,
            ),
          );
        } else {
          for (const t of suite.tests)
            io.out(
              `${t.id}  ${t.path}${t.labels.length ? `  [${t.labels.join(", ")}]` : ""}  ${t.description}`,
            );
          for (const e of suite.errors) io.err(`parse error: ${e.path}: ${e.error}`);
          if (!suite.tests.length && !suite.errors.length)
            io.out("no YAML tests found under tests/");
        }
        return suite.errors.length ? 1 : 0;
      }
      case "lint":
      case "check": {
        const config = loadConfig(io.cwd);
        const suite = loadSuite(io.cwd, join(io.cwd, ".fharentic", "data"));
        for (const e of suite.errors) io.err(`${e.path}: ${e.error}`);
        io.out(
          `${suite.tests.length} test(s), ${suite.modules.length} module(s), config ${config ? "ok" : "absent (defaults)"}, ${suite.errors.length} error(s)`,
        );
        return suite.errors.length ? 1 : 0;
      }
      case "run":
        return await cmdRun(io, args);
      case "doctor": {
        io.out(`node ${process.version}`);
        const exe = findChromiumExecutable(io.env);
        io.out(`chromium: ${exe ?? "not in Playwright cache (will try the chrome channel)"}`);
        const config = loadConfig(io.cwd);
        io.out(`config: ${config ? config.file : "absent"}`);
        const suite = loadSuite(io.cwd, join(io.cwd, ".fharentic", "data"));
        io.out(
          `tests: ${suite.tests.length}, modules: ${suite.modules.length}, parse errors: ${suite.errors.length}`,
        );
        try {
          const res = await api(io, "GET", "/api/health");
          io.out(`api: ${res.status === 200 ? `ok at ${apiBase(io)}` : `HTTP ${res.status}`}`);
        } catch {
          io.out(`api: not reachable at ${apiBase(io)} (session/results commands need it)`);
        }
        return 0;
      }
      case "quarantine": {
        const testId = positional(args)[0];
        if (!testId) {
          io.err("usage: fharentic quarantine <testId> [--off]");
          return 1;
        }
        const res = await api(io, "PUT", `/api/tests/${encodeURIComponent(testId)}/quarantine`, {
          quarantined: !args.includes("--off"),
        });
        io.out(
          res.status === 200
            ? `${testId} ${args.includes("--off") ? "unquarantined" : "quarantined"}`
            : res.text,
        );
        return res.status === 200 ? 0 : 1;
      }
      case "ai": {
        const [sub, ...rest] = args;
        if (sub === "select") {
          const diffFile = flag(rest, "--diff");
          const changed = diffFile
            ? changedFilesFromDiff(readFileSync(diffFile, "utf8"))
            : await gitChangedFiles(flag(rest, "--repo") ?? io.cwd);
          const suite = loadSuite(io.cwd, join(io.cwd, ".fharentic", "data"));
          const selection = selectTests(suite.tests, changed, true);
          io.out(JSON.stringify(selection, null, 2));
          return 0;
        }
        if (sub === "classify") {
          const res = await api(io, "GET", "/api/sessions");
          for (const s of res.json as { findings: Parameters<typeof classifyFinding>[0][] }[])
            for (const f of s.findings) io.out(`${classifyFinding(f)}  ${f.title}`);
          return 0;
        }
        if (sub === "triage") {
          const sessionId = flag(rest, "--session");
          const res = await api(io, "POST", "/api/triage", sessionId ? { sessionId } : {});
          io.out(JSON.stringify(res.json, null, 2));
          return res.status === 200 ? 0 : 1;
        }
        io.err("usage: fharentic ai select|classify|triage");
        return 1;
      }
      case "results": {
        const format = flag(args, "--format") ?? "json";
        const runId = flag(args, "--run");
        if (format === "junit") {
          const runs = runId
            ? null
            : ((await api(io, "GET", "/api/test-runs")).json as { id: string }[]);
          const idToFetch = runId ?? runs?.[0]?.id;
          if (!idToFetch) {
            io.err("no test runs recorded yet");
            return 1;
          }
          const res = await api(io, "GET", `/api/test-runs/${idToFetch}/junit`);
          io.out(res.text);
          return res.status === 200 ? 0 : 1;
        }
        const res = await api(io, "GET", runId ? `/api/test-runs/${runId}/json` : "/api/test-runs");
        io.out(JSON.stringify(res.json, null, 2));
        return res.status === 200 ? 0 : 1;
      }
      case "snapshot": {
        const suite = loadSuite(io.cwd, join(io.cwd, ".fharentic", "data"));
        const testId = positional(args)[0];
        const test = testId ? suite.tests.find((t) => t.id === testId) : suite.tests[0];
        if (!test) {
          io.err("no test to snapshot");
          return 1;
        }
        const config = loadConfig(io.cwd);
        const { baseUrl } = resolveEnv({ config, testEnv: test.env, processEnv: io.env });
        const url = test.url ?? baseUrl;
        if (!url) {
          io.err(`test ${test.id} has no url and no environment baseUrl`);
          return 1;
        }
        const executablePath = findChromiumExecutable(io.env);
        const browser = await chromium.launch({
          ...(executablePath ? { executablePath } : { channel: "chrome" }),
          headless: true,
          args: ["--no-sandbox"],
        });
        try {
          const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
          await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 });
          const dir = join(io.cwd, ".fharentic", "data", "baselines", test.id);
          mkdirSync(dir, { recursive: true });
          const file = join(dir, "snapshot.png");
          await page.screenshot({ path: file });
          io.out(`snapshot of ${url} saved to ${file}`);
        } finally {
          await browser.close().catch(() => undefined);
        }
        return 0;
      }
      case "mcp": {
        const lines = (async function* () {
          let buffer = "";
          for await (const chunk of process.stdin) {
            buffer += chunk.toString();
            let idx = buffer.indexOf("\n");
            while (idx >= 0) {
              yield buffer.slice(0, idx);
              buffer = buffer.slice(idx + 1);
              idx = buffer.indexOf("\n");
            }
          }
          if (buffer.trim()) yield buffer;
        })();
        await runMcp(io, lines, (line) => process.stdout.write(`${line}\n`));
        return 0;
      }
      case "session":
        return await cmdSession(io, args);
      case undefined:
      case "help":
      case "--help":
        io.out(HELP);
        return 0;
      default:
        io.err(`unknown command: ${cmd}\n\n${HELP}`);
        return 1;
    }
  } catch (e) {
    io.err(e instanceof Error ? e.message : String(e));
    return 1;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === join(dirname(process.argv[1]), "cli.ts");
if (isMain || process.env.FHARENTIC_CLI_MAIN === "1") {
  runCli(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    cwd: process.env.FHARENTIC_PROJECT_DIR ?? process.cwd(),
    env: process.env,
  }).then((code) => {
    process.exitCode = code;
  });
}
