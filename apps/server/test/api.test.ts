import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpRouter } from "effect/http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeAppLive } from "../src/app.js";

/**
 * API contract tests: the exact endpoints and JSON shapes apps/web uses,
 * exercised through the real Effect router against a temp SQLite DB.
 */
const dir = mkdtempSync(join(tmpdir(), "fharentic-api-"));
const { handler, dispose } = HttpRouter.toWebHandler(makeAppLive(join(dir, "api.db")), {
  disableLogger: true,
});

const call = async (
  method: string,
  path: string,
  body?: unknown,
): Promise<{
  status: number;
  // biome-ignore lint/suspicious/noExplicitAny: test helper reads arbitrary API JSON shapes
  json: any;
  text: string;
  type: string;
}> => {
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
    // markdown / plain text responses
  }
  return { status: res.status, json, text, type: res.headers.get("content-type") ?? "" };
};

beforeAll(async () => {
  const health = await call("GET", "/api/health");
  expect(health.json).toMatchObject({ ok: true, app: "fharentic" });
});
afterAll(async () => {
  await dispose();
  rmSync(dir, { recursive: true, force: true });
});

describe("sessions contract", () => {
  it("lists seeded sessions with the full session shape", async () => {
    const { status, json } = await call("GET", "/api/sessions");
    expect(status).toBe(200);
    expect(json).toHaveLength(3);
    expect(json[0]).toMatchObject({
      platform: expect.any(String),
      status: "completed",
      simulated: true,
      steps: expect.any(Array),
      testCases: expect.any(Array),
      findings: expect.any(Array),
      messages: expect.any(Array),
    });
  });

  it("creates a session, rejects a missing prompt with the v1 error", async () => {
    const bad = await call("POST", "/api/sessions", {});
    expect(bad.status).toBe(400);
    expect(bad.json).toEqual({ error: "prompt is required" });

    const created = await call("POST", "/api/sessions", {
      prompt: "Explore the checkout and login flow",
      platform: "Web",
      mode: "Explore",
      model: "test-model-1",
    });
    expect(created.status).toBe(201);
    expect(created.json.status).toBe("running");
    expect(created.json.model).toBe("test-model-1");
    expect(created.json.simulated).toBe(true);
    expect(created.json.steps.length).toBeGreaterThan(3);
    expect(created.json.testCases).toHaveLength(4);

    const fetched = await call("GET", `/api/sessions/${created.json.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.id).toBe(created.json.id);

    const missing = await call("GET", "/api/sessions/nope1234");
    expect(missing.status).toBe(404);
    expect(missing.json).toEqual({ error: "session not found" });
  });

  it("updates test cases, meta, findings and quarantine", async () => {
    const { json: sessions } = await call("GET", "/api/sessions");
    const session = sessions[0];
    const tc = session.testCases[0];

    const tcRes = await call("PUT", `/api/sessions/${session.id}/test-cases/${tc.id}`, {
      status: "fail",
      note: "repro on staging",
    });
    expect(tcRes.json).toMatchObject({ status: "fail", note: "repro on staging" });

    const meta = await call("PUT", `/api/sessions/${session.id}/meta`, {
      notes: "manual notes",
    });
    expect(meta.json.notes).toBe("manual notes");

    const added = await call("POST", `/api/sessions/${session.id}/findings`, {
      title: "Manual finding",
      severity: "critical",
      area: "Auth",
      description: "found by hand",
    });
    expect(added.status).toBe(201);
    expect(added.json).toMatchObject({ title: "Manual finding", status: "open" });

    const quarantined = await call("PUT", `/api/findings/${added.json.id}/status`, {
      status: "quarantined",
    });
    expect(quarantined.json.status).toBe("quarantined");

    const list = await call("GET", "/api/quarantine");
    expect(list.json).toHaveLength(1);
    expect(list.json[0]).toMatchObject({
      id: added.json.id,
      sessionId: session.id,
      sessionTitle: session.title,
    });

    const invalid = await call("PUT", `/api/findings/${added.json.id}/status`, {
      status: "bogus",
    });
    expect(invalid.status).toBe(400);
    expect(invalid.json).toEqual({ error: "invalid status" });
  });

  it("deletes a session and its nested rows", async () => {
    const created = await call("POST", "/api/sessions", {
      prompt: "Delete me",
      platform: "Web",
      mode: "Explore",
    });
    const sessionId = created.json.id as string;

    const deleted = await call("DELETE", `/api/sessions/${sessionId}`);
    expect(deleted.status).toBe(200);
    expect(deleted.json).toEqual({ ok: true });
    expect((await call("GET", `/api/sessions/${sessionId}`)).status).toBe(404);

    const again = await call("DELETE", `/api/sessions/${sessionId}`);
    expect(again.status).toBe(404);
    expect(again.json).toEqual({ error: "session not found" });
  });

  it("serves the run screenshot only when the file exists", async () => {
    const { json: sessions } = await call("GET", "/api/sessions");
    const sessionId = sessions[0].id as string;
    expect((await call("GET", `/api/sessions/${sessionId}/screenshot`)).status).toBe(404);

    const shotDir = join(dir, "screenshots");
    mkdirSync(shotDir, { recursive: true });
    writeFileSync(join(shotDir, `${sessionId}.png`), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const shot = await call("GET", `/api/sessions/${sessionId}/screenshot`);
    expect(shot.status).toBe(200);
    expect(shot.type).toContain("image/png");

    // Per-step evidence: only for steps that belong to this session.
    const stepId = sessions[0].steps[0].id as string;
    writeFileSync(
      join(shotDir, `${sessionId}-${stepId}.png`),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
    const stepShot = await call("GET", `/api/sessions/${sessionId}/screenshot?step=${stepId}`);
    expect(stepShot.status).toBe(200);
    expect((await call("GET", `/api/sessions/${sessionId}/screenshot?step=nope-123`)).status).toBe(
      404,
    );
    expect((await call("GET", `/api/sessions/${sessionId}/screenshot?step=../x`)).status).toBe(404);
  });

  it("rejects credential re-runs for unknown or URL-less sessions", async () => {
    const { json: sessions } = await call("GET", "/api/sessions");
    const plain = sessions.find((s: { targetUrl?: string }) => !s.targetUrl);
    expect(
      (await call("POST", `/api/sessions/${plain.id}/credentials`, { password: "x" })).status,
    ).toBe(400);
    expect((await call("POST", "/api/sessions/nope/credentials", { password: "x" })).status).toBe(
      404,
    );
    expect((await call("POST", `/api/sessions/${plain.id}/credentials`, {})).status).toBe(400);
  });

  it("exports the Markdown report", async () => {
    const { json: sessions } = await call("GET", "/api/sessions");
    const report = await call("GET", `/api/sessions/${sessions[0].id}/report.md`);
    expect(report.status).toBe(200);
    expect(report.type).toContain("text/markdown");
    expect(report.text).toContain(`# ${sessions[0].title}`);
    expect(report.text).toContain("## Findings");
    expect(report.text).toContain("Run mode: simulated");
  });
});

describe("providers contract", () => {
  it("never returns API keys and supports CRUD + active + test", async () => {
    const list = await call("GET", "/api/providers");
    expect(list.json.activeProviderId).toBe("simulated");
    expect(list.text).not.toContain('apiKey":');

    const created = await call("POST", "/api/providers", {
      name: "Local LLM",
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "test-api-key-value",
    });
    expect(created.status).toBe(201);
    expect(created.json.apiKeySet).toBe(true);
    expect(created.text).not.toContain("test-api-key-value");

    const active = await call("PUT", "/api/providers/active", {
      providerId: created.json.id,
    });
    expect(active.json).toEqual({ activeProviderId: created.json.id });

    const test = await call("POST", "/api/providers/simulated/test");
    expect(test.json).toEqual({
      ok: true,
      detail: "Built-in simulated provider is ready.",
    });

    const removed = await call("DELETE", `/api/providers/${created.json.id}`);
    expect(removed.json).toEqual({ ok: true });
    const after = await call("GET", "/api/providers");
    expect(after.json.activeProviderId).toBe("simulated");

    const builtin = await call("DELETE", "/api/providers/simulated");
    expect(builtin.status).toBe(400);
    expect(builtin.json).toEqual({
      error: "built-in providers cannot be deleted",
    });
  });

  it("lists a provider's models without exposing secrets", async () => {
    const models = await call("GET", "/api/providers/simulated/models");
    expect(models.status).toBe(200);
    expect(models.json.models).toEqual(["simulated-v1"]);
    expect((await call("GET", "/api/providers/nope/models")).status).toBe(404);
  });

  it("detects CLI providers by absolute path as well as PATH name", async () => {
    await call("PUT", "/api/providers/opencode", { command: process.execPath });
    const found = await call("POST", "/api/providers/opencode/test");
    expect(found.json.ok).toBe(true);
    expect(found.json.detail).toContain(process.execPath);

    await call("PUT", "/api/providers/opencode", {
      command: "/nonexistent/opencode",
    });
    const missing = await call("POST", "/api/providers/opencode/test");
    expect(missing.json.ok).toBe(false);
  });
});

describe("settings, checklist, rules, knowledge", () => {
  it("round-trips each resource", async () => {
    const settings = await call("PUT", "/api/settings", { workspace: "ws2" });
    expect(settings.json.workspace).toBe("ws2");
    expect(settings.json.name).toBeTruthy();

    const checklist = await call("PUT", "/api/checklist", {
      workspace: true,
      rules: true,
    });
    expect(checklist.json).toEqual({ workspace: true, rules: true });
    expect((await call("GET", "/api/checklist")).json).toEqual(checklist.json);

    const rule = await call("POST", "/api/rules", {
      name: "No prod data",
      group: "Safety",
      description: "staging only",
    });
    expect(rule.status).toBe(201);
    const toggled = await call("PUT", `/api/rules/${rule.json.id}`, {
      enabled: false,
    });
    expect(toggled.json.enabled).toBe(false);
    await call("DELETE", `/api/rules/${rule.json.id}`);
    const rules = await call("GET", "/api/rules");
    expect(rules.json.some((r: { id: string }) => r.id === rule.json.id)).toBe(false);

    const entry = await call("POST", "/api/knowledge", {
      group: "Engineering",
      title: "Environments",
      body: "staging first",
    });
    expect(entry.status).toBe(201);
    expect(entry.json.group).toBe("Engineering");
    const knowledge = await call("GET", "/api/knowledge");
    expect(knowledge.json[0].title).toBe("Environments");
  });

  it("scopes sessions per workspace and supports create/switch/delete", async () => {
    const initial = await call("GET", "/api/workspaces");
    expect(initial.status).toBe(200);
    const base = initial.json.current as string;

    const created = await call("POST", "/api/workspaces", { name: "second-ws" });
    expect(created.status).toBe(201);
    expect(created.json.current).toBe("second-ws");
    expect((await call("GET", "/api/sessions")).json).toHaveLength(0);

    const made = await call("POST", "/api/sessions", {
      prompt: "Second workspace session",
      platform: "Web",
      mode: "Explore",
    });
    expect(made.json.workspace).toBe("second-ws");

    const switched = await call("PUT", "/api/workspaces/active", { name: base });
    expect(switched.json.current).toBe(base);
    const sessions = (await call("GET", "/api/sessions")).json as { id: string }[];
    expect(sessions.some((s) => s.id === made.json.id)).toBe(false);
    expect(sessions.length).toBeGreaterThan(0);

    // Cross-workspace access is a 404, not a leak.
    expect((await call("GET", `/api/sessions/${made.json.id}`)).status).toBe(404);

    // A workspace that still has sessions cannot be deleted.
    expect((await call("DELETE", "/api/workspaces/second-ws")).status).toBe(400);

    await call("PUT", "/api/workspaces/active", { name: "second-ws" });
    expect((await call("DELETE", `/api/sessions/${made.json.id}`)).status).toBe(200);
    await call("PUT", "/api/workspaces/active", { name: base });
    expect((await call("DELETE", "/api/workspaces/second-ws")).status).toBe(200);
    const final = await call("GET", "/api/workspaces");
    expect(final.json.workspaces).not.toContain("second-ws");
  });

  it("unknown API routes keep the v1 404 shape", async () => {
    const res = await call("GET", "/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: "not found" });
  });
});
