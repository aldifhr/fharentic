import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";
import { HttpRouter } from "effect/http";
import { afterAll, describe, expect, it } from "vitest";
import { makeAppLive } from "../src/app.js";
import { MASKED_VALUE, planSteps, seed } from "../src/domain.js";
import { runTick } from "../src/run-engine.js";
import { StoredDbSchema } from "../src/schemas.js";
import { makeStoreLive, Store } from "../src/store.js";

/**
 * Explicit agent tooling steps: planSteps labels/tools, masked sensitive
 * values, seed timeline, v2 -> v3 migration, run results, test-case ->
 * finding links, and the API/report surface.
 */
const dir = mkdtempSync(join(tmpdir(), "fharentic-tooling-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const layerFor = (file: string) =>
  makeStoreLive(file).pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })));

const actions = (prompt: string) => planSteps(prompt).map((s) => s.action);

describe("planSteps tooling", () => {
  it("login brief yields Open/Type/Click Sign In/Check that, password masked", () => {
    const steps = planSteps("Test the login flow with a wrong password");
    expect(steps.length).toBeGreaterThanOrEqual(6);
    expect(steps.length).toBeLessThanOrEqual(10);
    expect(steps[0]).toMatchObject({ action: "Open /login", tool: "navigate", target: "/login" });
    expect(actions("Test the login flow")).toContain("Type into Email");
    expect(actions("Test the login flow")).toContain("Click Sign In");
    expect(actions("Test the login flow")).toContain("Check that the dashboard is visible");
    expect(steps.at(-1)).toMatchObject({ tool: "screenshot" });
    for (const s of steps) expect(s.label).toBe(s.action);
    const email = steps.find((s) => s.action === "Type into Email");
    expect(email).toMatchObject({
      tool: "type",
      target: "input[type=email] (Email field)",
      value: "qa@example.com",
    });
    const password = steps.find((s) => s.action === "Type into Password");
    expect(password?.value).toBe(MASKED_VALUE);
    expect(JSON.stringify(steps)).not.toMatch(/password123|hunter2/);
  });

  it("names the host from the brief like a real agent timeline", () => {
    const steps = planSteps("Explore login at https://simple-pos-pwdk.netlify.app please");
    expect(steps[0]?.action).toBe("Open simple-pos-pwdk.netlify.app/login");
    const pos = planSteps("Explore simple-pos-pwdk.netlify.app checkout and pay");
    expect(pos[0]?.action).toBe("Open simple-pos-pwdk.netlify.app");
  });

  it("checkout brief yields add item, voucher, checkout/pay, confirmation check", () => {
    const steps = planSteps("Explore the POS checkout: add items, apply a voucher, pay by card");
    const labels = steps.map((s) => s.action);
    expect(steps.length).toBeLessThanOrEqual(10);
    expect(labels).toContain("Click Add to Cart");
    expect(labels).toContain("Type into Voucher Code");
    expect(labels).toContain("Click Checkout");
    expect(labels).toContain("Click Pay Now");
    expect(labels).toContain("Check that the order confirmation is shown");
    expect(steps.at(-1)?.tool).toBe("screenshot");
  });

  it("search, form, and generic briefs get their own tooling sequences", () => {
    expect(actions('Search for "kopi" and open a result')).toEqual(
      expect.arrayContaining(["Type into Search", "Click the First Result"]),
    );
    expect(planSteps('Search for "kopi"').find((s) => s.tool === "type")?.value).toBe("kopi");
    expect(actions("Submit the registration form")).toEqual(
      expect.arrayContaining(["Type into Name", "Click Submit"]),
    );
    const generic = planSteps("Look around the settings page");
    expect(generic[0]?.tool).toBe("navigate");
    expect(generic.map((s) => s.action)).toContain("Click the Primary Action");
    expect(generic.map((s) => s.action)).toContain("Check that the main content is visible");
    expect(generic.length).toBeGreaterThanOrEqual(6);
    expect(generic.at(-1)?.tool).toBe("screenshot");
  });

  it("combined briefs stay within 10 steps and keep the core actions", () => {
    const steps = planSteps("Login, then checkout with a voucher and pay");
    expect(steps.length).toBeLessThanOrEqual(10);
    expect(steps.map((s) => s.action)).toEqual(
      expect.arrayContaining(["Type into Email", "Click Sign In", "Click Checkout"]),
    );
    expect(steps.at(-1)?.tool).toBe("screenshot");
  });
});

describe("seed timeline and finding links", () => {
  it("seed steps are labelled tooling with results; failing case links its finding", () => {
    const db = seed();
    for (const session of db.sessions) {
      expect(session.steps.length).toBeGreaterThanOrEqual(6);
      for (const s of session.steps) {
        expect(s.action).toBe(s.label);
        expect(s.result).toContain("Simulated:");
      }
      const failed = session.testCases.find((tc) => tc.status === "fail");
      expect(failed?.linkedFindingIds).toEqual([session.findings[0]?.id]);
    }
    expect(db.sessions[0]?.steps[0]?.action).toBe("Open simple-pos-pwdk.netlify.app");
    const password = db.sessions[1]?.steps.find((s) => s.action === "Type into Password");
    expect(password?.value).toBe(MASKED_VALUE);
  });
});

describe("schemas: legacy shapes still decode", () => {
  it("steps/test cases without tooling or link fields are accepted", () => {
    const legacy = JSON.parse(JSON.stringify(seed())) as ReturnType<typeof seed>;
    for (const session of legacy.sessions) {
      for (const s of session.steps) {
        delete s.action;
        delete s.tool;
        delete s.target;
        delete s.value;
        delete s.result;
      }
      for (const tc of session.testCases) delete tc.linkedFindingIds;
    }
    const decoded = Schema.decodeUnknownSync(StoredDbSchema, { onExcessProperty: "error" })(legacy);
    expect(decoded.sessions[0]?.steps[0]?.label).toContain("Open");
  });

  it("tooling fields and linkedFindingIds decode; a bogus tool is rejected", () => {
    const current = JSON.parse(JSON.stringify(seed())) as ReturnType<typeof seed>;
    const decoded = Schema.decodeUnknownSync(StoredDbSchema, { onExcessProperty: "error" })(
      current,
    );
    expect(decoded.sessions[0]?.steps[1]?.action).toContain("Investigator agent");
    expect(decoded.sessions[0]?.testCases[1]?.linkedFindingIds).toHaveLength(1);
    const bogus = JSON.parse(JSON.stringify(seed())) as ReturnType<typeof seed>;
    const first = bogus.sessions[0]?.steps[0];
    if (first) first.tool = "teleport" as never;
    expect(() =>
      Schema.decodeUnknownSync(StoredDbSchema, { onExcessProperty: "error" })(bogus),
    ).toThrow();
  });
});

describe("migration v2 -> v3", () => {
  it("adds tooling + link columns, backfills action, persists masked values", async () => {
    const file = join(dir, "v2.db");
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '2'), ('initialized', '1'),
        ('active_provider_id', 'simulated');
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, idx INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL, prompt TEXT NOT NULL, platform TEXT NOT NULL,
        mode TEXT NOT NULL, status TEXT NOT NULL, simulated INTEGER NOT NULL,
        provider_name TEXT NOT NULL, model TEXT NOT NULL, seed INTEGER,
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        duration_sec REAL NOT NULL, charter TEXT NOT NULL, notes TEXT NOT NULL,
        script TEXT NOT NULL, summary TEXT NOT NULL);
      INSERT INTO sessions VALUES ('s1', 0, 'Old login run', 'login', 'Web',
        'Explore', 'completed', 1, 'Simulated (built-in)', 'simulated-v1', NULL,
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 10, 'login', '', '', 'done');
      CREATE TABLE steps (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
        idx INTEGER NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL,
        status TEXT NOT NULL, at TEXT);
      INSERT INTO steps VALUES ('st1', 's1', 0, 'Type into Password', 'old step',
        'done', '2026-01-01T00:00:00.000Z');
      CREATE TABLE test_cases (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
        idx INTEGER NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
        note TEXT NOT NULL);
      INSERT INTO test_cases VALUES ('tc1', 's1', 0, 'Login works', 'fail', '');
    `);
    raw.close();

    const first = ManagedRuntime.make(layerFor(file));
    try {
      const loaded = await first.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const db = yield* store.db;
          const session = db.sessions[0];
          expect(session?.steps[0]?.action).toBe("Type into Password");
          expect(session?.steps[0]?.tool).toBeUndefined();
          expect(session?.testCases[0]?.linkedFindingIds).toBeUndefined();
          yield* store.mutate((draft) => {
            const s = draft.sessions[0];
            const step = s?.steps[0];
            if (step) {
              step.tool = "type";
              step.target = "input[type=password] (Password field)";
              step.value = "a-real-password";
              step.result = "Simulated: element found and value accepted (masked).";
            }
            const tc = s?.testCases[0];
            if (tc) tc.linkedFindingIds = ["finding-1"];
          });
          return yield* store.db;
        }),
      );
      // Masked in memory/API shape too, not only on disk.
      expect(loaded.sessions[0]?.steps[0]?.value).toBe(MASKED_VALUE);
    } finally {
      await first.dispose();
    }

    const check = new DatabaseSync(file, { readOnly: true });
    const stepRow = check
      .prepare(`SELECT action, tool, target, value, result FROM steps WHERE id = 'st1'`)
      .get() as Record<string, unknown>;
    expect(stepRow).toMatchObject({
      action: "Type into Password",
      tool: "type",
      value: MASKED_VALUE,
    });
    const tcRow = check
      .prepare(`SELECT linked_finding_ids FROM test_cases WHERE id = 'tc1'`)
      .get() as Record<string, unknown>;
    expect(JSON.parse(String(tcRow.linked_finding_ids))).toEqual(["finding-1"]);
    const version = check
      .prepare(`SELECT value FROM meta WHERE key = 'schema_version'`)
      .get() as Record<string, unknown>;
    expect(version.value).toBe("5");
    check.close();

    const second = ManagedRuntime.make(layerFor(file));
    try {
      const db = await second.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          return yield* store.db;
        }),
      );
      expect(db.sessions[0]?.steps[0]).toMatchObject({
        action: "Type into Password",
        tool: "type",
        value: MASKED_VALUE,
        result: "Simulated: element found and value accepted (masked).",
      });
      expect(db.sessions[0]?.testCases[0]?.linkedFindingIds).toEqual(["finding-1"]);
    } finally {
      await second.dispose();
    }
  });
});

describe("run tick results and finding link", () => {
  it("finished steps carry simulated results; failing case links the finding", async () => {
    const file = join(dir, "run.db");
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      const session = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const sessionId = yield* store.mutate((draft) => {
            const s = draft.sessions[0];
            if (!s) throw new Error("seed session missing");
            s.prompt = "Test the login flow";
            s.status = "running";
            s.steps = planSteps(s.prompt);
            s.findings = [];
            s.testCases = s.testCases.map((tc) => ({
              ...tc,
              status: "untested" as const,
              linkedFindingIds: [],
            }));
            return s.id;
          });
          let done = false;
          for (let i = 0; i < 25 && !done; i++) {
            done = yield* runTick(store, sessionId, Date.now());
          }
          const db = yield* store.db;
          return db.sessions.find((s) => s.id === sessionId);
        }),
      );
      expect(session?.status).toBe("completed");
      expect(session?.steps.every((s) => s.status === "done")).toBe(true);
      expect(session?.steps.every((s) => s.result?.startsWith("Simulated:"))).toBe(true);
      expect(session?.findings.length).toBeGreaterThan(0);
      const failed = session?.testCases.find((tc) => tc.status === "fail");
      expect(failed?.linkedFindingIds).toEqual([session?.findings[0]?.id]);
    } finally {
      await runtime.dispose();
    }
  });
});

describe("API + report surface", () => {
  const { handler, dispose } = HttpRouter.toWebHandler(makeAppLive(join(dir, "api.db")), {
    disableLogger: true,
  });
  afterAll(async () => {
    await dispose();
  });
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    const text = await res.text();
    // biome-ignore lint/suspicious/noExplicitAny: parsed API JSON, shape asserted per test
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      // markdown response
    }
    return { status: res.status, json, text };
  };

  it("session API returns tooling fields and linkedFindingIds", async () => {
    const created = await call("POST", "/api/sessions", {
      prompt: "Test the login flow",
      platform: "Web",
      mode: "Explore",
    });
    expect(created.status).toBe(201);
    const steps = created.json.steps as Record<string, unknown>[];
    expect(steps[0]).toMatchObject({ action: "Open /login", tool: "navigate" });
    expect(steps.find((s) => s.action === "Type into Email")).toMatchObject({
      tool: "type",
      value: "qa@example.com",
    });
    expect(steps.find((s) => s.action === "Type into Password")?.value).toBe(MASKED_VALUE);
    expect(steps.map((s) => s.action)).toContain("Click Sign In");

    const { json: sessions } = await call("GET", "/api/sessions");
    const seedLogin = sessions.find(
      (s: { title: string }) => s.title === "Login and password reset sweep",
    );
    const failed = seedLogin.testCases.find((tc: { status: string }) => tc.status === "fail");
    expect(failed.linkedFindingIds).toHaveLength(1);
    expect(seedLogin.findings.map((f: { id: string }) => f.id)).toContain(
      failed.linkedFindingIds[0],
    );
    expect(seedLogin.steps[1]).toMatchObject({ action: "Type into Email", tool: "type" });
    expect(seedLogin.steps[1].result).toContain("Simulated:");
  });

  it("report.md contains the agent step timeline with masked values", async () => {
    const { json: sessions } = await call("GET", "/api/sessions");
    const seedLogin = sessions.find(
      (s: { title: string }) => s.title === "Login and password reset sweep",
    );
    const report = await call("GET", `/api/sessions/${seedLogin.id}/report.md`);
    expect(report.status).toBe(200);
    expect(report.text).toContain("## Agent steps (simulated run)");
    expect(report.text).toContain("[done] Open /login (navigate)");
    expect(report.text).toContain("Type into Email (type)");
    expect(report.text).toContain("Click Sign In (click)");
    expect(report.text).toContain(`value: ${MASKED_VALUE}`);
    expect(report.text).toContain("Email field");
    expect(report.text).toContain("result: Simulated:");
  });
});
