import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, ManagedRuntime } from "effect";
import { HttpRouter } from "effect/http";
import { afterAll, describe, expect, it } from "vitest";
import { makeAppLive } from "../src/app.js";
import { toolStep } from "../src/domain.js";
import { makeVideoResponse, parseRange } from "../src/http.js";
import {
  extractBriefUrl,
  extractCredentials,
  fieldValueFor,
  findChromiumExecutable,
  hasProblemEvidence,
  isDestructiveLabel,
  runRealExploration,
  selectSafeClicks,
  validatePlannedSteps,
  validateTargetUrl,
  videoFilePath,
} from "../src/real-run.js";
import { makeStoreLive, Store } from "../src/store.js";

const dir = mkdtempSync(join(tmpdir(), "fharentic-real-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("brief URL extraction and target validation", () => {
  it("extracts the first http(s) URL and strips trailing punctuation", () => {
    expect(extractBriefUrl("Explore https://example.com/login, please")).toEqual({
      kind: "ok",
      url: "https://example.com/login",
    });
    expect(extractBriefUrl("(see http://127.0.0.1:5173/app)")).toEqual({
      kind: "ok",
      url: "http://127.0.0.1:5173/app",
    });
    expect(extractBriefUrl("Explore the login flow")).toEqual({ kind: "none" });
  });

  it("allows localhost/private only as explicitly named, blocks metadata/file/credentials", () => {
    expect(validateTargetUrl("http://localhost:3000/").ok).toBe(true);
    expect(validateTargetUrl("http://192.168.1.10/admin").ok).toBe(true);
    expect(validateTargetUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateTargetUrl("http://metadata.google.internal/").ok).toBe(false);
    expect(validateTargetUrl("https://user:secret@example.com/").ok).toBe(false);
    expect(validateTargetUrl("file:///etc/passwd").ok).toBe(false);
    expect(extractBriefUrl("open file:///etc/passwd").kind).toBe("blocked");
    expect(extractBriefUrl("test http://169.254.169.254/").kind).toBe("blocked");
  });

  it("extracts explicit credentials only", () => {
    expect(extractCredentials("login as qa@example.com password: hunter2 please")).toEqual({
      email: "qa@example.com",
      password: "hunter2",
    });
    expect(extractCredentials("test the password field")).toEqual({});
    // Sentence punctuation after the password is prose, not part of it.
    expect(
      extractCredentials("login with standard_user, password: secret_sauce. Then open the cart."),
    ).toEqual({ password: "secret_sauce" });
  });
});

describe("safe-action planning", () => {
  it("blocks destructive click labels, allows sign in/search", () => {
    for (const label of [
      "Delete account",
      "Pay Now",
      "Place Order",
      "Logout",
      "Checkout",
      "Submit",
    ]) {
      expect(isDestructiveLabel(label), label).toBe(true);
    }
    for (const label of ["Sign In", "Search", "Add to Cart", "Apply", "Continue", "View Cart"]) {
      expect(isDestructiveLabel(label), label).toBe(false);
    }
  });

  it("fills only safe fields; password only with explicit credentials", () => {
    const email = { index: 0, kind: "input" as const, label: "Email", inputType: "email" };
    const password = { index: 1, kind: "input" as const, label: "Password", inputType: "password" };
    const search = { index: 2, kind: "input" as const, label: "Search", inputType: "search" };
    const card = { index: 3, kind: "input" as const, label: "Card number", inputType: "text" };
    expect(fieldValueFor(email, "explore")?.value).toBe("qa@example.com");
    expect(fieldValueFor(password, "explore the login")).toBeNull();
    expect(fieldValueFor(password, "password: hunter2")?.display).toBe("••••••••");
    expect(fieldValueFor(search, 'search for "shoes"')?.value).toBe("shoes");
    expect(fieldValueFor(card, "checkout")).toBeNull();
  });

  it("selects same-origin non-destructive clicks only", () => {
    const clicks = selectSafeClicks(
      [
        { index: 0, kind: "button", label: "Delete" },
        { index: 1, kind: "link", label: "External", href: "https://other.example/" },
        { index: 2, kind: "link", label: "About", href: "http://127.0.0.1:9/about" },
        { index: 3, kind: "button", label: "Sign In" },
      ],
      "http://127.0.0.1:9/",
    );
    expect(clicks.map((c) => c.label)).toEqual(["Sign In", "About"]);
  });

  it("marks problem evidence from console errors and 4xx/5xx", () => {
    const consoleLog = (level: string) => ({
      id: "c",
      at: "2026-01-01T00:00:00.000Z",
      level,
      text: "x",
      offsetMs: 0,
    });
    const networkLog = (status: number | null) => ({
      id: "n",
      at: "2026-01-01T00:00:00.000Z",
      method: "GET",
      url: "http://x/",
      status,
      durationMs: 1,
      offsetMs: 0,
    });
    expect(hasProblemEvidence([consoleLog("error")], [])).toBe(true);
    expect(hasProblemEvidence([consoleLog("log")], [networkLog(200)])).toBe(false);
    expect(hasProblemEvidence([], [networkLog(500)])).toBe(true);
    expect(hasProblemEvidence([], [networkLog(null)])).toBe(false);
  });

  it("rejects unsafe LLM plans so exploration falls back", () => {
    const destructive = [
      toolStep("Click Pay Now", "click", { detail: "pay", target: "button (Pay Now)" }),
    ];
    expect(validatePlannedSteps(destructive, "https://example.com/", "checkout").ok).toBe(false);
    const passwordNoCreds = [
      toolStep("Type into Password", "type", { detail: "pw", target: "input[type=password]" }),
    ];
    expect(validatePlannedSteps(passwordNoCreds, "https://example.com/", "login").ok).toBe(false);
    const safe = [
      toolStep("Type into Email", "type", { detail: "email", target: "input[type=email]" }),
      toolStep("Click Sign In", "click", { detail: "submit", target: "button (Sign In)" }),
    ];
    expect(validatePlannedSteps(safe, "https://example.com/", "login").ok).toBe(true);
  });

  it("discovers Chromium from env, then the Playwright cache", () => {
    const fakeHome = join(dir, "home");
    const exe = join(
      fakeHome,
      ".cache/ms-playwright/chromium_headless_shell-9999/chrome-headless-shell-linux64/chrome-headless-shell",
    );
    mkdirSync(join(exe, ".."), { recursive: true });
    writeFileSync(exe, "");
    expect(findChromiumExecutable({}, fakeHome)).toBe(exe);
    expect(findChromiumExecutable({ CHROMIUM_PATH: exe }, join(dir, "nowhere"))).toBe(exe);
    expect(findChromiumExecutable({}, join(dir, "nowhere"))).toBeNull();
  });
});

describe("video endpoint helpers", () => {
  it("parses ranges and rejects traversal ids", () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange("bytes=0-9", 100)).toEqual({ start: 0, end: 9 });
    expect(parseRange("bytes=90-", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=100-", 100)).toBe("unsatisfiable");
    expect(parseRange("bytes=abc", 100)).toBe("unsatisfiable");
    expect(videoFilePath(dir, "../secret")).toBeNull();
    expect(videoFilePath(dir, "a/b")).toBeNull();
    expect(videoFilePath(dir, "abc-123")).toBe(join(dir, "videos", "abc-123.webm"));
  });

  it("serves full and partial WebM, 416 for bad ranges, 404 for missing", async () => {
    const dataDir = join(dir, "video-data");
    mkdirSync(join(dataDir, "videos"), { recursive: true });
    writeFileSync(join(dataDir, "videos", "sess-1.webm"), Buffer.alloc(100, 7));
    const full = makeVideoResponse(dataDir, "sess-1", undefined);
    expect(full.status).toBe(200);
    const partial = makeVideoResponse(dataDir, "sess-1", "bytes=10-19");
    expect(partial.status).toBe(206);
    expect(partial.headers["content-range"]).toBe("bytes 10-19/100");
    expect(makeVideoResponse(dataDir, "sess-1", "bytes=999-").status).toBe(416);
    expect(makeVideoResponse(dataDir, "../sess-1", undefined).status).toBe(404);
    expect(makeVideoResponse(dataDir, "missing", undefined).status).toBe(404);
  });
});

describe("migration v3 -> v4", () => {
  it("adds real-run columns/tables idempotently and persists logs + video", async () => {
    const file = join(dir, "v3.db");
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '3'), ('initialized', '1'),
        ('active_provider_id', 'simulated');
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, idx INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL, prompt TEXT NOT NULL, platform TEXT NOT NULL,
        mode TEXT NOT NULL, status TEXT NOT NULL, simulated INTEGER NOT NULL,
        provider_name TEXT NOT NULL, model TEXT NOT NULL, seed INTEGER,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        duration_sec REAL NOT NULL, charter TEXT NOT NULL, notes TEXT NOT NULL,
        script TEXT NOT NULL, summary TEXT NOT NULL);
      INSERT INTO sessions VALUES ('s1', 0, 'Old run', 'login', 'Web',
        'Explore', 'completed', 1, 'Simulated (built-in)', 'simulated-v1', NULL,
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 10, 'login', '', '', 'done');
      CREATE TABLE steps (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
        idx INTEGER NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL,
        status TEXT NOT NULL, at TEXT, action TEXT, tool TEXT, target TEXT,
        value TEXT, result TEXT);
      INSERT INTO steps VALUES ('st1', 's1', 0, 'Open /login', 'old', 'done',
        '2026-01-01T00:00:00.000Z', 'Open /login', 'navigate', '/login', NULL, 'ok');
    `);
    raw.close();

    const layerFor = (f: string) =>
      makeStoreLive(f).pipe(Layer.provideMerge(SqliteClient.layer({ filename: f })));
    const first = ManagedRuntime.make(layerFor(file));
    try {
      await first.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const db = yield* store.db;
          expect(db.sessions[0]?.runMode).toBe("simulated");
          expect(db.sessions[0]?.video).toBeNull();
          expect(db.sessions[0]?.consoleLogs).toEqual([]);
          yield* store.mutate((draft) => {
            const s = draft.sessions[0];
            if (!s) throw new Error("session missing");
            s.runMode = "real";
            s.simulated = false;
            s.targetUrl = "http://127.0.0.1:9/";
            s.videoPath = "s1.webm";
            s.video = { url: "/api/sessions/s1/video", durationSec: 7 };
            s.consoleLogs = [
              {
                id: "c1",
                at: "2026-01-01T00:00:01.000Z",
                level: "error",
                text: "boom",
                offsetMs: 120,
              },
            ];
            s.networkLogs = [
              {
                id: "n1",
                at: "2026-01-01T00:00:01.000Z",
                method: "GET",
                url: "http://127.0.0.1:9/api",
                status: 500,
                durationMs: 12,
                offsetMs: 100,
              },
            ];
            const step = s.steps[0];
            if (step) {
              step.offsetMs = 42;
              step.problem = true;
            }
          });
        }),
      );
    } finally {
      await first.dispose();
    }

    const check = new DatabaseSync(file, { readOnly: true });
    const version = check.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as {
      value: string;
    };
    expect(version.value).toBe("7");
    const tables = check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
      name: string;
    }[];
    expect(tables.map((r) => r.name)).toContain("console_logs");
    expect(tables.map((r) => r.name)).toContain("network_logs");
    check.close();

    // Restart: migration is idempotent, data survives.
    const second = ManagedRuntime.make(layerFor(file));
    try {
      const db = await second.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          return yield* store.db;
        }),
      );
      const s = db.sessions[0];
      expect(s?.runMode).toBe("real");
      expect(s?.targetUrl).toBe("http://127.0.0.1:9/");
      expect(s?.video).toEqual({ url: "/api/sessions/s1/video", durationSec: 7 });
      expect(s?.videoPath).toBe("s1.webm");
      expect(s?.consoleLogs?.[0]?.text).toBe("boom");
      expect(s?.networkLogs?.[0]?.status).toBe(500);
      expect(s?.steps[0]).toMatchObject({ offsetMs: 42, problem: true });
    } finally {
      await second.dispose();
    }
  });
});

// --- Smoke: real Playwright run against a local fixture ---------------------

const chromiumPath = findChromiumExecutable();

describe.skipIf(!chromiumPath)("smoke: real run against local fixture", () => {
  it("records steps, console, network, findings and a seekable video", async () => {
    const fixture: Server = createServer((req, res) => {
      if (req.url === "/api/boom") {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end("boom");
        return;
      }
      if (req.url === "/about") {
        res.writeHead(200, { "content-type": "text/html" });
        res.end("<html><title>About</title><body><main><h1>About QA</h1></main></body></html>");
        return;
      }
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<html><title>Fixture Login</title><body><main>
          <h1>Welcome QA</h1>
          <form>
            <label>Email <input type="email" name="email"></label>
            <label>Password <input type="password" name="password"></label>
            <button type="button" id="signin">Sign In</button>
            <button type="button">Delete account</button>
          </form>
          <a href="/about">About</a>
          <div style="height:1600px"></div>
          <script>
            console.error("fixture console error");
            fetch("/api/boom");
            document.getElementById("signin").addEventListener("click", () => {
              console.log("sign in clicked");
            });
          </script></main></body></html>`);
    });
    await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    const address = fixture.address();
    if (!address || typeof address === "string") throw new Error("fixture has no port");
    const targetUrl = `http://127.0.0.1:${address.port}/`;

    const dbFile = join(dir, "smoke.db");
    const { handler, dispose } = HttpRouter.toWebHandler(makeAppLive(dbFile), {
      disableLogger: true,
    });
    const call = async (method: string, path: string, body?: unknown, headers = {}) => {
      const res = await handler(
        new Request(`http://localhost${path}`, {
          method,
          headers: { "content-type": "application/json", ...headers },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
      return res;
    };
    try {
      const created = await call("POST", "/api/sessions", {
        prompt: `Explore the login form at ${targetUrl} and check for errors`,
        platform: "Web",
        mode: "Explore",
      });
      expect(created.status).toBe(201);
      // biome-ignore lint/suspicious/noExplicitAny: API JSON shape asserted below
      const createdJson: any = await created.json();
      expect(createdJson.runMode).toBe("real");
      expect(createdJson.simulated).toBe(false);
      expect(createdJson.targetUrl).toBe(targetUrl);
      expect(createdJson.video).toBeNull();
      expect(createdJson.videoPath).toBeUndefined();
      const sessionId = createdJson.id as string;

      // biome-ignore lint/suspicious/noExplicitAny: API JSON shape asserted below
      let session: any = null;
      const deadline = Date.now() + 45_000;
      while (Date.now() < deadline) {
        const res = await call("GET", `/api/sessions/${sessionId}`);
        session = await res.json();
        if (session.status !== "running") break;
        await new Promise((r) => setTimeout(r, 300));
      }
      expect(session.status).toBe("completed");
      const labels = session.steps.map((s: { label: string }) => s.label);
      expect(labels[0]).toContain("Open 127.0.0.1");
      expect(labels.some((l: string) => l.startsWith("Type into Email"))).toBe(true);
      expect(labels.some((l: string) => l === "Click Sign In")).toBe(true);
      expect(labels.some((l: string) => l.includes("Delete"))).toBe(false);
      expect(labels.some((l: string) => l.startsWith("Check that the main content"))).toBe(true);
      expect(labels.at(-1)).toBe("Take a screenshot");
      expect(session.steps.length).toBeLessThanOrEqual(12);
      for (const step of session.steps) {
        expect(typeof step.offsetMs).toBe("number");
        expect(step.result).toBeTruthy();
      }
      const problemSteps = session.steps.filter((s: { problem?: boolean }) => s.problem);
      expect(problemSteps.length).toBeGreaterThan(0);

      expect(
        session.consoleLogs.some(
          (l: { level: string; text: string }) =>
            l.level === "error" && l.text.includes("fixture console error"),
        ),
      ).toBe(true);
      expect(
        session.networkLogs.some(
          (l: { url: string; status: number | null }) =>
            l.url.includes("/api/boom") && l.status === 500,
        ),
      ).toBe(true);
      expect(session.findings.length).toBeGreaterThan(0);
      expect(session.summary).toContain("Real Playwright run");
      expect(session.summary).toContain("console entries");
      expect(session.video.url).toBe(`/api/sessions/${sessionId}/video`);
      expect(session.video.durationSec).toBeGreaterThan(0);
      expect(existsSync(join(dir, "videos", `${sessionId}.webm`))).toBe(true);

      const video = await call("GET", session.video.url);
      expect(video.status).toBe(200);
      expect(video.headers.get("content-type")).toContain("video/webm");
      const videoBytes = new Uint8Array(await video.arrayBuffer());
      expect(videoBytes.length).toBeGreaterThan(1_000);

      const range = await call("GET", session.video.url, undefined, {
        range: "bytes=0-99",
      });
      expect(range.status).toBe(206);
      expect(range.headers.get("content-range")).toBe(`bytes 0-99/${videoBytes.length}`);
      expect(new Uint8Array(await range.arrayBuffer()).length).toBe(100);

      const badRange = await call("GET", session.video.url, undefined, {
        range: `bytes=${videoBytes.length + 10}-`,
      });
      expect(badRange.status).toBe(416);
      const traversal = await call("GET", "/api/sessions/..%2F..%2Fsecret/video");
      expect(traversal.status).toBe(404);

      console.info(
        `SMOKE real run: target=${targetUrl} steps=${session.steps.length} ` +
          `labels=${JSON.stringify(labels)} console=${session.consoleLogs.length} ` +
          `network=${session.networkLogs.length} findings=${session.findings.length} ` +
          `videoBytes=${videoBytes.length} videoDurationSec=${session.video.durationSec}`,
      );
    } finally {
      await dispose();
      fixture.close();
    }
  }, 60_000);

  it("brief without URL stays simulated with empty logs and no video", async () => {
    const dbFile = join(dir, "simulated.db");
    const { handler, dispose } = HttpRouter.toWebHandler(makeAppLive(dbFile), {
      disableLogger: true,
    });
    try {
      const res = await handler(
        new Request("http://localhost/api/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prompt: "Explore the login flow",
            platform: "Web",
            mode: "Explore",
          }),
        }),
      );
      expect(res.status).toBe(201);
      // biome-ignore lint/suspicious/noExplicitAny: API JSON shape asserted below
      const json: any = await res.json();
      expect(json.runMode).toBe("simulated");
      expect(json.simulated).toBe(true);
      expect(json.video).toBeNull();
      expect(json.consoleLogs).toEqual([]);
      expect(json.networkLogs).toEqual([]);
      expect(json.targetUrl).toBeUndefined();

      const blocked = await handler(
        new Request("http://localhost/api/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            prompt: "Open file:///etc/passwd",
            platform: "Web",
            mode: "Explore",
          }),
        }),
      );
      expect(blocked.status).toBe(400);
    } finally {
      await dispose();
    }
  });

  it("follow-up message re-runs for real and overwrites the video", async () => {
    const fixture: Server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(
        "<html><title>Plain</title><body><main><h1>Plain page</h1><button>Continue</button></main></body></html>",
      );
    });
    await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    const address = fixture.address();
    if (!address || typeof address === "string") throw new Error("fixture has no port");
    const targetUrl = `http://127.0.0.1:${address.port}/`;
    const dbFile = join(dir, "followup.db");
    const { handler, dispose } = HttpRouter.toWebHandler(makeAppLive(dbFile), {
      disableLogger: true,
    });
    const call = async (method: string, path: string, body?: unknown) =>
      handler(
        new Request(`http://localhost${path}`, {
          method,
          headers: { "content-type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      );
    // biome-ignore lint/suspicious/noExplicitAny: API JSON shape asserted below
    const waitDone = async (sessionId: string): Promise<any> => {
      const deadline = Date.now() + 45_000;
      while (Date.now() < deadline) {
        // biome-ignore lint/suspicious/noExplicitAny: API JSON shape asserted below
        const session: any = await (await call("GET", `/api/sessions/${sessionId}`)).json();
        if (session.status !== "running") return session;
        await new Promise((r) => setTimeout(r, 300));
      }
      throw new Error("run did not finish");
    };
    try {
      // biome-ignore lint/suspicious/noExplicitAny: API JSON shape asserted below
      const created: any = await (
        await call("POST", "/api/sessions", {
          prompt: `Check ${targetUrl}`,
          platform: "Web",
          mode: "Explore",
        })
      ).json();
      const first = await waitDone(created.id);
      expect(first.status).toBe("completed");
      expect(first.video.url).toBe(`/api/sessions/${created.id}/video`);
      const firstSteps = first.steps.length;

      const follow = await call("POST", `/api/sessions/${created.id}/messages`, {
        text: "Run it again please",
      });
      expect(follow.status).toBe(200);
      const second = await waitDone(created.id);
      expect(second.status).toBe("completed");
      expect(second.runMode).toBe("real");
      // Latest run replaces steps/logs; video file overwritten in place.
      expect(second.steps.length).toBe(firstSteps);
      expect(second.messages.length).toBeGreaterThan(first.messages.length);
      expect(existsSync(join(dir, "videos", `${created.id}.webm`))).toBe(true);
      const video = await call("GET", second.video.url);
      expect(video.status).toBe(200);
      expect(new Uint8Array(await video.arrayBuffer()).length).toBeGreaterThan(1_000);
    } finally {
      await dispose();
      fixture.close();
    }
  }, 90_000);

  it("executes safe LLM-planned steps in the real browser", async () => {
    const fixture: Server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<html><title>Planned</title><body><main><h1>Dashboard</h1>
          <label>Email <input type="email"></label>
          <button>Sign In</button></main></body></html>`);
    });
    await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
    const address = fixture.address();
    if (!address || typeof address === "string") throw new Error("fixture has no port");
    try {
      const result = await runRealExploration({
        sessionId: "planned-smoke",
        brief: `login at http://127.0.0.1:${address.port}/`,
        targetUrl: `http://127.0.0.1:${address.port}/`,
        dataDir: join(dir, "planned-data"),
        plannedSteps: [
          toolStep("Type into Email", "type", {
            detail: "Enter email",
            target: "input[type=email] (Email field)",
            value: "qa@example.com",
          }),
          toolStep("Click Sign In", "click", {
            detail: "Submit",
            target: "button (Sign In)",
          }),
          toolStep("Check that the dashboard is visible", "assert", {
            detail: "Dashboard heading renders",
            target: "main (Dashboard)",
          }),
        ],
      });
      expect(result.execution).toBe("planned");
      expect(result.status).toBe("completed");
      expect(result.steps.map((s) => s.label)).toContain("Type into Email");
      expect(result.steps.every((s) => s.status === "done")).toBe(true);
      expect(result.videoPath).toBe("planned-smoke.webm");
    } finally {
      fixture.close();
    }
  }, 60_000);
});
