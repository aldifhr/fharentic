import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpRouter } from "effect/http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { axeFindings } from "../src/accessibility.js";
import {
  analytics,
  briefTestCases,
  changedFilesFromDiff,
  classifyFinding,
  junitXml,
  planPrCases,
  selectTests,
  triageFindings,
} from "../src/analysis.js";
import { makeAppLive } from "../src/app.js";
import { runCli, runMcp } from "../src/cli.js";
import { pngDiffRatio, runYamlTest } from "../src/yaml-runner.js";
import {
  discoverTests,
  loadConfig,
  parseYamlTest,
  renderTemplate,
  resolveEnv,
} from "../src/yaml-test.js";

const FIXTURE_HTML = `<!doctype html><html><head><title>Fixture</title></head><body>
<h1>Fixture Shop</h1>
<form id="login">
  <label for="email">Email</label><input id="email" type="email" placeholder="you@example.com">
  <label for="password">Password</label><input id="password" type="password">
  <label for="plan">Plan</label>
  <select id="plan"><option value="free">Free</option><option value="pro">Pro</option></select>
  <button type="submit">Sign In</button>
</form>
<p id="status">Signed out</p>
<button id="greet">Greet</button>
<button id="dialog-btn">Open Dialog</button>
<input id="upload" type="file" aria-label="Upload file">
<div id="box" style="color: rgb(255, 0, 0)">Red box</div>
<a href="/other">Other page</a>
<script>
  document.getElementById("login").addEventListener("submit", (e) => {
    e.preventDefault();
    document.getElementById("status").textContent = "Welcome back";
    localStorage.setItem("signedIn", "yes");
  });
  document.getElementById("greet").addEventListener("click", () => {
    document.getElementById("status").textContent = "Hello there";
    fetch("/api/data").catch(() => {});
  });
  document.getElementById("dialog-btn").addEventListener("click", () => {
    document.getElementById("status").textContent = confirm("Sure?") ? "Dialog accepted" : "Dialog dismissed";
  });
</script></body></html>`;

let server: Server;
let baseUrl: string;
const root = mkdtempSync(join(tmpdir(), "fharentic-clone-"));
const projectDir = join(root, "project");
const dataDir = join(root, "data");

beforeAll(async () => {
  mkdirSync(join(projectDir, "tests"), { recursive: true });
  mkdirSync(join(projectDir, "modules"), { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  server = createServer((req, res) => {
    if (req.url === "/api/data") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, items: [1, 2] }));
    } else if (req.url === "/other") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end("<h1>Other page</h1>");
    } else {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(FIXTURE_HTML);
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${address.port}`;
  writeFileSync(
    join(projectDir, "tests", "fixture.test.yaml"),
    [
      "fileType: fharentic/test/v1",
      "id: fixture-smoke",
      `url: ${baseUrl}`,
      "description: Fixture smoke test",
      "labels: [smoke]",
      'paths: ["apps/web/**"]',
      "steps:",
      "  - checkPageContains: Fixture Shop",
      "  - click: Greet",
      "  - checkPageContains: Hello there",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(projectDir, "fharentic.config.yaml"),
    [
      "fileType: fharentic/config/v1",
      "defaultEnvironment: local",
      "environments:",
      "  local:",
      `    baseUrl: ${baseUrl}`,
      "    variables: { TEST_USER: qa@example.com }",
      "    secrets: [TEST_PASSWORD]",
      "targets:",
      "  smoke: { environment: local, labels: [smoke] }",
      'include: ["tests/**/*.test.yaml"]',
      "",
    ].join("\n"),
  );
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  rmSync(root, { recursive: true, force: true });
});

describe("YAML format + parser", () => {
  it("parses a full test file with parameters, labels, before/after", () => {
    const parsed = parseYamlTest(
      [
        "fileType: fharentic/test/v1",
        "id: login-flow",
        "url: https://example.com/login",
        "description: Login works",
        "labels: [smoke, auth]",
        "parameters:",
        "  - name: email",
        "    default: qa@example.com",
        "before:",
        "  - navigate: /login",
        "steps:",
        "  - type: { label: Email, value: '{{ params.email }}' }",
        "  - click: Sign In",
        "  - assert: Welcome",
        "after:",
        "  - screenshot: done",
      ].join("\n"),
      join(projectDir, "tests", "login.test.yaml"),
      projectDir,
    );
    expect(parsed.id).toBe("login-flow");
    expect(parsed.labels).toEqual(["smoke", "auth"]);
    expect(parsed.steps.map((s) => s.action)).toEqual(["type", "click", "assert"]);
    expect(parsed.parameters[0]).toMatchObject({ name: "email", default: "qa@example.com" });
  });

  it("rejects unknown and unsupported actions with a clear message", () => {
    const wrap = (step: string) =>
      parseYamlTest(
        `fileType: fharentic/test/v1\nid: x\nsteps:\n  - ${step}\n`,
        join(projectDir, "tests", "x.test.yaml"),
        projectDir,
      );
    expect(() => wrap("teleport: home")).toThrow(/unknown step action "teleport"/);
    expect(() => wrap("registerRequestListener: /api")).toThrow(/not available yet/);
    expect(() =>
      parseYamlTest(
        "fileType: nope\nsteps: []\n",
        join(projectDir, "tests", "x.test.yaml"),
        projectDir,
      ),
    ).toThrow(/fileType must be/);
  });

  it("templates env/params/vars and errors on missing values", () => {
    const ctx = { env: { A: "1" }, params: { b: "2" }, vars: { c: "3" } };
    expect(renderTemplate("{{ env.A }}-{{ params.b }}-{{ c }}", ctx)).toBe("1-2-3");
    expect(() => renderTemplate("{{ env.MISSING }}", ctx)).toThrow(/has no value/);
  });

  it("discovers tests/modules and loads config with env precedence", () => {
    const config = loadConfig(projectDir);
    expect(config?.defaultEnvironment).toBe("local");
    const { tests, errors } = discoverTests(projectDir, config);
    expect(errors).toEqual([]);
    expect(tests.map((t) => t.id)).toContain("fixture-smoke");
    const resolved = resolveEnv({
      config,
      testEnv: { TEST_USER: "file@example.com" },
      processEnv: { TEST_USER: "proc@example.com", TEST_PASSWORD: "s3cret" },
    });
    // process env beats config + test file; secrets come from the process env.
    expect(resolved.env.TEST_USER).toBe("proc@example.com");
    expect(resolved.env.TEST_PASSWORD).toBe("s3cret");
    expect(resolved.baseUrl).toBe(baseUrl);
  });
});

describe("analysis helpers", () => {
  const fakeTest = (id: string, paths: string[], labels: string[] = []) =>
    parseYamlTest(
      `fileType: fharentic/test/v1\nid: ${id}\nlabels: [${labels.join(", ")}]\npaths: [${paths.map((p) => `"${p}"`).join(", ")}]\nsteps:\n  - assert: ok\n`,
      join(projectDir, "tests", `${id}.test.yaml`),
      projectDir,
    );

  it("classifies failures from evidence", () => {
    const base = { title: "", area: "", description: "", actual: "", evidence: "" };
    expect(classifyFinding({ ...base, title: "Console error: boom", area: "Console" })).toBe(
      "application",
    );
    expect(classifyFinding({ ...base, actual: "locator not found: Sign In" })).toBe(
      "test-authorship",
    );
    expect(classifyFinding({ ...base, actual: "Chromium launch failed" })).toBe("infrastructure");
    expect(classifyFinding({ ...base, actual: "authLoad: no saved auth state" })).toBe(
      "test-authorship",
    );
  });

  it("selects tests from a diff, with full-suite fallback", () => {
    const tests = [fakeTest("web", ["apps/web/**"]), fakeTest("api", ["apps/server/**"])];
    const diff =
      "diff --git a/apps/web/src/App.tsx b/apps/web/src/App.tsx\n+++ b/apps/web/src/App.tsx\n";
    expect(changedFilesFromDiff(diff)).toEqual(["apps/web/src/App.tsx"]);
    const selection = selectTests(tests, changedFilesFromDiff(diff), true);
    expect(selection.selected.map((s) => s.testId)).toEqual(["web"]);
    expect(selection.skipped).toEqual(["api"]);
    expect(selection.fallbackFull).toBe(false);
    const fallback = selectTests(tests, ["docs/readme.md"], true);
    expect(fallback.fallbackFull).toBe(true);
    expect(fallback.selected).toHaveLength(2);
  });

  it("triages into groups with a proposal, plans PR cases, brief cases", () => {
    const finding = {
      id: "f1",
      title: "Total wrong",
      severity: "high" as const,
      area: "Checkout",
      description: "",
      repro: "",
      expected: "Total is 10",
      actual: "Total is 12",
      evidence: "",
      status: "open" as const,
      sessionId: "s1",
    };
    const groups = triageFindings([finding], "https://example.com");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.proposal?.content).toContain("fharentic/test/v1");
    expect(
      planPrCases(["apps/web/App.tsx"], "https://preview.example.com").map((c) => c.kind),
    ).toEqual(["happy", "error", "edge", "adjacent", "visual", "performance"]);
    expect(briefTestCases("test login and checkout with accessibility").map((c) => c.title)).toContain(
      "Accessibility: keyboard walk, names, axe WCAG 2.2 AA",
    );
  });

  it("exports JUnit and analytics", () => {
    const run = {
      id: "r1",
      startedAt: "2026-12-23T00:00:00Z",
      finishedAt: "2026-12-23T00:01:00Z",
      status: "failed" as const,
      target: null,
      results: [
        {
          testId: "a",
          path: "tests/a.test.yaml",
          status: "passed" as const,
          durationMs: 100,
          steps: [],
          activity: [],
          consoleErrors: [],
          networkErrors: [],
          findings: [],
        },
        {
          testId: "b",
          path: "tests/b.test.yaml",
          status: "failed" as const,
          durationMs: 200,
          steps: [
            {
              index: 0,
              action: "assert",
              label: "assert x",
              status: "failed" as const,
              detail: "nope",
              durationMs: 5,
            },
          ],
          activity: [],
          consoleErrors: [],
          networkErrors: [],
          findings: [],
          error: "nope",
        },
      ],
    };
    const xml = junitXml(run);
    expect(xml).toContain('tests="2" failures="1"');
    expect(xml).toContain('<failure message="nope">');
    const stats = analytics({ testRuns: [run], findings: [], sessions: [] });
    expect(stats.passRate).toBe(0.5);
  });

  it("maps axe results to confirmed/advisory findings", () => {
    const findings = axeFindings(
      "https://example.com",
      [
        {
          id: "color-contrast",
          impact: "serious",
          help: "Contrast",
          helpUrl: "https://x",
          tags: ["wcag2aa"],
          nodes: [{ target: ["#a"] }],
        },
      ],
      [
        {
          id: "label",
          impact: null,
          help: "Labels",
          helpUrl: "https://x",
          tags: ["wcag2a"],
          nodes: [{ target: ["#b"] }],
        },
      ],
    );
    expect(findings[0]).toMatchObject({
      category: "accessibility-confirmed",
      reproduction: "confirmed",
    });
    expect(findings[1]).toMatchObject({ category: "accessibility-advisory" });
  });
});

describe("YAML runner smoke (real Chromium, local fixture)", () => {
  it("executes the core step set end to end", async () => {
    writeFileSync(join(projectDir, "upload.txt"), "hello upload");
    writeFileSync(
      join(projectDir, "modules", "greet.module.yaml"),
      'fileType: fharentic/module/v1\nid: greet\nparameters: [{ name: who, default: there }]\nsteps:\n  - click: Greet\n  - checkPageContains: "Hello {{ params.who }}"\n',
    );
    const { modules } = discoverTests(projectDir, loadConfig(projectDir));
    const test = parseYamlTest(
      [
        "fileType: fharentic/test/v1",
        "id: smoke-all",
        `url: ${baseUrl}`,
        "description: core steps",
        "steps:",
        "  - checkPageContains: Fixture Shop",
        "  - module: { module: greet, parameters: { who: there } }",
        "  - extract: { css: '#status', as: statusText }",
        "  - assert: '{{ vars.statusText }}'",
        "  - type: { label: Email, value: qa@example.com }",
        "  - type: { label: Password, value: hunter2 }",
        "  - select: { label: Plan, value: pro }",
        "  - dialog: accept",
        "  - click: Open Dialog",
        "  - checkPageContains: Dialog accepted",
        "  - checkElementAttribute: { css: '#email', attribute: type, value: email }",
        "  - checkElementStyle: { css: '#box', property: color, value: 'rgb(255, 0, 0)' }",
        "  - checkElementName: { css: '#upload', name: Upload }",
        "  - fileUpload: { label: Upload file, path: upload.txt }",
        "  - recordRequests: {}",
        "  - click: Greet",
        "  - getRecordedRequests: { contains: /api/data, minCount: 1 }",
        "  - request: { url: /api/data, expectStatus: 200, contains: '\"ok\":true' }",
        "  - mock: { url: '**/api/data', status: 500, body: { error: boom } }",
        "  - request: { url: /api/data, expectStatus: 500 }",
        "  - removeRouteMock: '**/api/data'",
        "  - header: { name: x-fharentic, value: '1' }",
        "  - cookie: { name: qa, value: '1' }",
        "  - localStorage: { key: theme, value: dark }",
        "  - javascript: { code: 'localStorage.getItem(\"theme\")', saveAs: theme }",
        '  - javascript: { code: \'if (localStorage.getItem("theme") !== "dark") throw new Error("theme not dark")\' }',
        "  - javascript: { runtime: node, code: '1 + 2', saveAs: three }",
        "  - if:",
        "      condition: { checkPageContains: Hello }",
        "      then:",
        "        - checkPageContains: Hello there",
        "      else:",
        "        - assert: unreachable",
        "  - scroll: down",
        "  - scroll: up",
        "  - hover: Greet",
        "  - focus: { label: Email }",
        "  - press: Tab",
        "  - keyDown: Shift",
        "  - keyUp: Shift",
        "  - offline: {}",
        "  - online: {}",
        "  - assertVisually: { text: Fixture Shop }",
        "  - visualDiff: { name: home }",
        "  - visualDiff: { name: home }",
        "  - authSave: { name: fixture }",
        "  - newTab: /other",
        "  - checkPageContains: Other page",
        "  - switchTab: { index: 0 }",
        "  - navigate: /other",
        "  - goBack: {}",
        "  - goForward: {}",
        "  - refresh: {}",
        "  - waitForUrl: other",
        "  - navigate: /",
        "  - checkPageDoesNotContain: Definitely not here",
        "  - assert: Missing text here",
        "    soft: true",
        "after:",
        "  - screenshot: after",
      ].join("\n"),
      join(projectDir, "tests", "smoke-all.test.yaml"),
      projectDir,
    );
    const result = await runYamlTest(test, {
      projectDir,
      dataDir,
      modules,
      env: {},
      baseUrl,
    });
    // One soft assertion fails on purpose; everything else must pass.
    const hard = result.steps.filter((s) => s.status === "failed");
    expect(hard, JSON.stringify(hard, null, 2)).toEqual([]);
    expect(result.steps.some((s) => s.status === "soft-failed")).toBe(true);
    expect(result.status).toBe("failed"); // soft failure still fails the test
    // Second run re-verifies the locator cache written by the first.
    const second = await runYamlTest(test, { projectDir, dataDir, modules, env: {}, baseUrl });
    expect(second.activity.join("\n")).toMatch(/locator cache verified|healed/);
  }, 90_000);

  it("act explores programmatically and authLoad reuses saved state", async () => {
    const test = parseYamlTest(
      [
        "fileType: fharentic/test/v1",
        "id: act-auth",
        `url: ${baseUrl}`,
        "steps:",
        "  - authLoad: { name: fixture }",
        "  - act: { goal: 'click Greet', postcondition: Hello there }",
      ].join("\n"),
      join(projectDir, "tests", "act.test.yaml"),
      projectDir,
    );
    const result = await runYamlTest(test, { projectDir, dataDir, modules: [], env: {}, baseUrl });
    expect(result.status, JSON.stringify(result.steps, null, 2)).toBe("passed");
  }, 60_000);

  it("png diff ratio is 0 for identical screenshots", async () => {
    const { chromium } = await import("playwright-core");
    const { findChromiumExecutable } = await import("../src/real-run.js");
    const exe = findChromiumExecutable();
    const browser = await chromium.launch({
      ...(exe ? { executablePath: exe } : { channel: "chrome" }),
      headless: true,
      args: ["--no-sandbox"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 200, height: 100 } });
      await page.setContent("<body style='background:#fff'><h1>Hi</h1></body>");
      const a = await page.screenshot();
      const b = await page.screenshot();
      expect(pngDiffRatio(a, b)).toBe(0);
      await page.setContent("<body style='background:#000'><h1>Hi</h1></body>");
      const c = await page.screenshot();
      expect(pngDiffRatio(a, c)).toBeGreaterThan(0.5);
    } finally {
      await browser.close();
    }
  }, 60_000);
});

describe("clone API endpoints", () => {
  const { handler, dispose } = HttpRouter.toWebHandler(
    makeAppLive(join(root, "api.db"), { projectDir }),
    { disableLogger: true },
  );
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      // xml/markdown
    }
    return { status: res.status, json: json as never, text };
  };
  afterAll(async () => {
    await dispose();
  });

  it("serves features, tests, selection, schedules, analytics", async () => {
    const features = await call("GET", "/api/features");
    expect(features.status).toBe(200);
    expect((features.json as { id: string }[]).map((f) => f.id)).toContain("accessibility");

    const tests = await call("GET", "/api/tests");
    expect((tests.json as { tests: { id: string }[] }).tests.map((t) => t.id)).toContain(
      "fixture-smoke",
    );

    const selection = await call("POST", "/api/test-selection", {
      diffText: "diff --git a/apps/web/src/App.tsx b/apps/web/src/App.tsx\n",
    });
    expect(
      (selection.json as { selected: { testId: string }[] }).selected.map((s) => s.testId),
    ).toContain("fixture-smoke");

    const schedule = await call("POST", "/api/schedules", {
      name: "hourly smoke",
      intervalMinutes: 60,
      testIds: ["fixture-smoke"],
    });
    expect(schedule.status).toBe(201);
    const schedules = await call("GET", "/api/schedules");
    expect(schedules.json as unknown[]).toHaveLength(1);
    const removed = await call(
      "DELETE",
      `/api/schedules/${(schedule.json as { id: string }).id}`,
      {},
    );
    expect(removed.status).toBe(200);

    const analyticsRes = await call("GET", "/api/analytics");
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.json).toMatchObject({ findings: expect.any(Object) });
  });

  it("runs YAML tests, persists history, exports junit/json, quarantine skips", async () => {
    const run = await call("POST", "/api/tests/run", { ids: ["fixture-smoke"] });
    expect(run.status).toBe(201);
    expect(run.json).toMatchObject({ status: "passed" });
    const runId = (run.json as { id: string }).id;

    const history = await call("GET", "/api/test-runs");
    expect((history.json as { id: string }[]).map((r) => r.id)).toContain(runId);

    const junit = await call("GET", `/api/test-runs/${runId}/junit`);
    expect(junit.text).toContain("<testsuites");
    const jsonRun = await call("GET", `/api/test-runs/${runId}/json`);
    expect(jsonRun.json).toMatchObject({ id: runId });

    const quarantine = await call("PUT", "/api/tests/fixture-smoke/quarantine", {
      quarantined: true,
    });
    expect(quarantine.json).toEqual({ id: "fixture-smoke", quarantined: true });
    const skippedRun = await call("POST", "/api/tests/run", { ids: ["fixture-smoke"] });
    expect((skippedRun.json as { results: { status: string }[] }).results[0]?.status).toBe(
      "skipped",
    );
    await call("PUT", "/api/tests/fixture-smoke/quarantine", { quarantined: false });
  }, 60_000);

  it("classification override, working-as-intended knowledge, triage approval gate", async () => {
    const sessions = await call("GET", "/api/sessions");
    const seed = (sessions.json as { id: string; findings: { id: string }[] }[]).find(
      (s) => s.findings.length,
    ) as { id: string; findings: { id: string }[] };
    const findingId = seed.findings[0]?.id as string;

    const classified = await call("PUT", `/api/findings/${findingId}/classification`, {
      classification: "infrastructure",
    });
    expect(classified.json).toMatchObject({ classification: "infrastructure" });
    const bad = await call("PUT", `/api/findings/${findingId}/classification`, {
      classification: "nope",
    });
    expect(bad.status).toBe(400);

    const triage = await call("POST", "/api/triage", { sessionId: seed.id });
    expect(triage.status).toBe(200);
    expect((triage.json as { groups: unknown[] }).groups.length).toBeGreaterThan(0);

    const unapproved = await call("POST", "/api/triage/apply", {
      path: "tests/regression-x.test.yaml",
      content: "fileType: fharentic/test/v1\nid: x\nsteps:\n  - assert: ok\n",
    });
    expect(unapproved.status).toBe(400);
    const approved = await call("POST", "/api/triage/apply", {
      approved: true,
      path: "tests/regression-x.test.yaml",
      content: "fileType: fharentic/test/v1\nid: regression-x\nsteps:\n  - assert: ok\n",
    });
    expect(approved.status).toBe(201);

    const wai = await call("POST", `/api/findings/${findingId}/working-as-intended`, {
      note: "By design",
    });
    expect(wai.status).toBe(201);
    expect(wai.json).toMatchObject({
      finding: { status: "resolved" },
      knowledge: { group: "Product" },
    });
  });

  it("pr-plan is honest when the diff cannot be read", async () => {
    const plan = await call("POST", "/api/pr-plan", {
      prUrl: "https://example.com/not-a-pr",
      previewUrl: baseUrl,
    });
    expect(plan.status).toBe(200);
    expect(plan.json).toMatchObject({ diffAvailable: false });
    expect((plan.json as { cases: unknown[] }).cases).toHaveLength(6);
  });
});

describe("CLI + MCP", () => {
  it("init/list/lint work in a temp project", async () => {
    const dir = join(root, "cli-project");
    mkdirSync(dir, { recursive: true });
    const lines: string[] = [];
    const io = {
      out: (l: string) => lines.push(l),
      err: (l: string) => lines.push(l),
      cwd: dir,
      env: {},
    };
    expect(await runCli(["init"], io)).toBe(0);
    expect(await runCli(["init"], io)).toBe(0); // idempotent, no overwrite
    expect(await runCli(["list"], io)).toBe(0);
    expect(lines.join("\n")).toContain("example-home");
    expect(await runCli(["lint"], io)).toBe(0);
    expect(await runCli(["session", "stop", "x"], io)).toBe(1);
    expect(lines.join("\n")).toContain("not available yet");
  });

  it("mcp lists tools and tests over stdio JSON-RPC", async () => {
    const out: string[] = [];
    async function* input() {
      yield JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" });
      yield JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });
      yield JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "list_tests", arguments: {} },
      });
    }
    await runMcp(
      { out: () => undefined, err: () => undefined, cwd: projectDir, env: {} },
      input(),
      (line) => out.push(line),
    );
    expect(out).toHaveLength(3);
    expect(out[1]).toContain("list_tests");
    expect(out[2]).toContain("fixture-smoke");
  });
});
