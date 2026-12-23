import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import type { Finding, Platform, Session, TestCase } from "@fharentic/shared/types";
import { Effect, Schema } from "effect";
import { HttpRouter, type HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  finding,
  id,
  now,
  planSteps,
  publicProvider,
  type StoredProvider,
  step,
  testCase,
} from "./domain.js";
import { ApiError, badRequest, notFound } from "./errors.js";
import { commandExists, ProviderRegistry } from "./providers.js";
import { RunEngine } from "./run-engine.js";
import {
  ActiveProviderBody,
  ChecklistBody,
  CreateKnowledgeBody,
  CreateProviderBody,
  CreateRuleBody,
  CreateSessionBody,
  checked,
  decodeBody,
  FindingBody,
  FindingStatusBody,
  KnowledgeSchema,
  MessageBody,
  MetaBody,
  ProviderSchema,
  RuleSchema,
  SessionSchema,
  SettingsBody,
  SettingsSchema,
  TestCaseBody,
  ToggleRuleBody,
  UpdateProviderBody,
} from "./schemas.js";
import { Store } from "./store.js";

/**
 * HTTP API (Effect HttpRouter). Endpoint paths and JSON shapes are exactly
 * the v1 contract the web app already uses; only the implementation moved
 * from raw node:http to Effect services + Schema-validated bodies.
 */

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(serverRoot, "..", "web", "dist");

const json = (body: unknown, status = 200) =>
  HttpServerResponse.json(body, { status }).pipe(
    Effect.catch(() =>
      Effect.succeed(HttpServerResponse.jsonUnsafe({ error: "internal error" }, { status: 500 })),
    ),
  );

type Handler = (
  req: HttpServerRequest.HttpServerRequest,
) => Effect.Effect<HttpServerResponse.HttpServerResponse, ApiError, HttpRouter.RouteContext>;

/** Wrap a handler: ApiError -> its status/{error}; anything else -> 500. */
const wrap =
  (handler: Handler): Handler =>
  (req) =>
    handler(req).pipe(
      Effect.catch((e) =>
        e instanceof ApiError
          ? json({ error: e.message }, e.status)
          : Effect.logError(e).pipe(Effect.flatMap(() => json({ error: "internal error" }, 500))),
      ),
    );

/** Read a JSON body the v1 way: empty or unparseable body becomes {}. */
const readBody = (req: HttpServerRequest.HttpServerRequest) =>
  req.json.pipe(
    Effect.catch(() => Effect.succeed({})),
    Effect.map((v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? v : {})),
  );

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
};

const serveStatic = (urlPath: string) =>
  Effect.sync(() => {
    const rel = urlPath === "/" ? "index.html" : normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
    let file = join(DIST, rel);
    if (!existsSync(file)) file = join(DIST, "index.html");
    if (!existsSync(file)) {
      return HttpServerResponse.text(
        "Web build not found. Run `npm run build` first, or use `npm run dev`.",
        { status: 503, contentType: "text/plain" },
      );
    }
    return HttpServerResponse.uint8Array(readFileSync(file), {
      contentType: MIME[extname(file)] ?? "application/octet-stream",
    });
  });

export const RoutesLive = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const store = yield* Store;
    const registry = yield* ProviderRegistry;
    const engine = yield* RunEngine;

    const add = (method: "GET" | "POST" | "PUT" | "DELETE" | "*", path: string, handler: Handler) =>
      router.add(method, path as `/${string}`, wrap(handler));

    const param = (name: string) => HttpRouter.params.pipe(Effect.map((p) => p[name] ?? ""));

    yield* add("GET", "/api/health", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        return yield* json({
          ok: true,
          app: "fharentic",
          sessions: db.sessions.length,
        });
      }),
    );

    // --- Sessions -----------------------------------------------------------
    yield* add("GET", "/api/sessions", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const sessions = [...db.sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        return yield* json(yield* checked(Schema.Array(SessionSchema), sessions));
      }),
    );

    yield* add("POST", "/api/sessions", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(
          CreateSessionBody,
          yield* readBody(req),
          "prompt is required",
        );
        const prompt = (body.prompt ?? "").trim();
        if (!prompt) return yield* Effect.fail(badRequest("prompt is required"));
        const platform = (
          ["Web", "iOS", "Android", "macOS"].includes(body.platform ?? "") ? body.platform : "Web"
        ) as Platform;
        const provider =
          db.providers.find((p) => p.id === (body.providerId ?? db.activeProviderId)) ??
          db.providers[0];
        const planned = yield* registry.forProvider(provider).plan(provider, prompt);
        const steps = planned.steps ?? planSteps(prompt);
        const session: Session = {
          id: id(),
          title: prompt.length > 56 ? `${prompt.slice(0, 56)}…` : prompt,
          prompt,
          platform,
          mode: body.mode ?? "Explore",
          status: "running",
          simulated: true,
          providerName: provider.name,
          model: provider.model || "—",
          createdAt: now(),
          updatedAt: now(),
          durationSec: 0,
          charter: body.charter ?? prompt,
          notes: "",
          script: body.script ?? "",
          steps,
          testCases: [
            testCase("Main flow completes without error"),
            testCase("Invalid input shows a clear message"),
            testCase("Empty state offers a next action"),
            testCase("Double submit is prevented"),
          ],
          findings: [],
          messages: [
            { id: id(), role: "user", text: prompt, at: now() },
            ...(planned.planNote
              ? [{ id: id(), role: "agent" as const, text: planned.planNote, at: now() }]
              : []),
          ],
          summary: "",
        };
        db.sessions.unshift(session);
        yield* store.save;
        yield* engine.start(session.id);
        return yield* json(yield* checked(SessionSchema, session), 201);
      }),
    );

    yield* add("GET", "/api/sessions/:id", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const sessionId = yield* param("id");
        const session = db.sessions.find((s) => s.id === sessionId);
        if (!session) return yield* Effect.fail(notFound("session not found"));
        return yield* json(yield* checked(SessionSchema, session));
      }),
    );

    yield* add("POST", "/api/sessions/:id/messages", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const sessionId = yield* param("id");
        const session = db.sessions.find((s) => s.id === sessionId);
        if (!session) return yield* Effect.fail(notFound("session not found"));
        const body = yield* decodeBody(MessageBody, yield* readBody(req), "text is required");
        const text = (body.text ?? "").trim();
        if (!text) return yield* Effect.fail(badRequest("text is required"));
        session.messages.push({ id: id(), role: "user", text, at: now() });
        session.steps.push(
          step(
            `Follow-up: ${text.length > 48 ? `${text.slice(0, 48)}…` : text}`,
            "Re-check the requested area and update findings.",
          ),
          step("Update findings", "Merge new observations into the report."),
        );
        session.status = "running";
        session.updatedAt = now();
        yield* store.save;
        yield* engine.start(session.id);
        return yield* json(yield* checked(SessionSchema, session));
      }),
    );

    yield* add("PUT", "/api/sessions/:id/test-cases/:tcId", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const sessionId = yield* param("id");
        const session = db.sessions.find((s) => s.id === sessionId);
        const tcId = yield* param("tcId");
        const tc = session?.testCases.find((t) => t.id === tcId);
        if (!session || !tc) return yield* Effect.fail(notFound("test case not found"));
        const body = yield* decodeBody(TestCaseBody, yield* readBody(req));
        if (["untested", "pass", "fail", "blocked"].includes(body.status ?? ""))
          tc.status = body.status as TestCase["status"];
        if (body.note !== undefined) tc.note = body.note;
        session.updatedAt = now();
        yield* store.save;
        return yield* json(tc);
      }),
    );

    yield* add("PUT", "/api/sessions/:id/meta", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const sessionId = yield* param("id");
        const session = db.sessions.find((s) => s.id === sessionId);
        if (!session) return yield* Effect.fail(notFound("session not found"));
        const body = yield* decodeBody(MetaBody, yield* readBody(req));
        if (body.charter !== undefined) session.charter = body.charter;
        if (body.notes !== undefined) session.notes = body.notes;
        if (body.script !== undefined) session.script = body.script;
        session.updatedAt = now();
        yield* store.save;
        return yield* json(yield* checked(SessionSchema, session));
      }),
    );

    yield* add("POST", "/api/sessions/:id/findings", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const sessionId = yield* param("id");
        const session = db.sessions.find((s) => s.id === sessionId);
        if (!session) return yield* Effect.fail(notFound("session not found"));
        const body = yield* decodeBody(FindingBody, yield* readBody(req), "title is required");
        const title = (body.title ?? "").trim();
        if (!title) return yield* Effect.fail(badRequest("title is required"));
        const f = finding(
          title,
          (["critical", "high", "medium", "low"].includes(body.severity ?? "")
            ? body.severity
            : "medium") as Finding["severity"],
          body.area ?? "General",
          body.description ?? "",
        );
        f.repro = body.repro ?? f.repro;
        f.expected = body.expected ?? "";
        f.actual = body.actual ?? f.actual;
        f.evidence = body.evidence ?? "";
        session.findings.unshift(f);
        session.updatedAt = now();
        yield* store.save;
        return yield* json(f, 201);
      }),
    );

    yield* add("GET", "/api/sessions/:id/report.md", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const sessionId = yield* param("id");
        const s = db.sessions.find((x) => x.id === sessionId);
        if (!s) return yield* Effect.fail(notFound("session not found"));
        const md = [
          `# ${s.title}`,
          "",
          `- Platform: ${s.platform} · Status: ${s.status} · Simulated run: yes (v1)`,
          `- Charter: ${s.charter}`,
          "",
          "## Summary",
          s.summary || "(run not finished)",
          "",
          "## Test cases",
          ...s.testCases.map((t) => `- [${t.status}] ${t.title}${t.note ? ` — ${t.note}` : ""}`),
          "",
          "## Findings",
          ...s.findings.flatMap((f) => [
            `### [${f.severity}] ${f.title} (${f.area})`,
            "",
            f.description,
            "",
            "**Steps to reproduce**",
            f.repro,
            "",
            `**Expected:** ${f.expected}`,
            `**Actual:** ${f.actual}`,
            f.evidence ? `**Evidence:** ${f.evidence}` : "",
            "",
          ]),
          s.notes ? `## Notes\n${s.notes}` : "",
        ].join("\n");
        return HttpServerResponse.text(md, {
          contentType: "text/markdown; charset=utf-8",
          headers: {
            "content-disposition": `attachment; filename="fharentic-${s.id}-report.md"`,
          },
        });
      }),
    );

    // --- Providers ----------------------------------------------------------
    yield* add("GET", "/api/providers", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        for (const p of db.providers)
          if (p.kind === "cli") p.installed = yield* commandExists(p.command);
        return yield* json({
          providers: yield* checked(Schema.Array(ProviderSchema), db.providers.map(publicProvider)),
          activeProviderId: db.activeProviderId,
        });
      }),
    );

    yield* add("POST", "/api/providers", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(
          CreateProviderBody,
          yield* readBody(req),
          "name, baseUrl and model are required",
        );
        const name = (body.name ?? "").trim();
        const baseUrl = (body.baseUrl ?? "").trim();
        const model = (body.model ?? "").trim();
        if (!name || !baseUrl || !model)
          return yield* Effect.fail(badRequest("name, baseUrl and model are required"));
        const p: StoredProvider = {
          id: id(),
          kind: "custom",
          name,
          baseUrl,
          model,
          command: "",
          apiKey: body.apiKey ?? "",
          apiKeySet: Boolean(body.apiKey),
          installed: null,
          builtin: false,
        };
        db.providers.push(p);
        yield* store.save;
        return yield* json(yield* checked(ProviderSchema, publicProvider(p)), 201);
      }),
    );

    yield* add("PUT", "/api/providers/active", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(ActiveProviderBody, yield* readBody(req));
        const p = db.providers.find((x) => x.id === body.providerId);
        if (!p) return yield* Effect.fail(notFound("provider not found"));
        if (body.model !== undefined) p.model = body.model;
        db.activeProviderId = p.id;
        yield* store.save;
        return yield* json({ activeProviderId: db.activeProviderId });
      }),
    );

    yield* add("POST", "/api/providers/:id/test", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const providerId = yield* param("id");
        const p = db.providers.find((x) => x.id === providerId);
        if (!p) return yield* Effect.fail(notFound("provider not found"));
        const result = yield* registry.forProvider(p).test(p);
        if (result.installed !== undefined) {
          p.installed = result.installed;
          yield* store.save;
        }
        return yield* json({ ok: result.ok, detail: result.detail });
      }),
    );

    yield* add("PUT", "/api/providers/:id", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const providerId = yield* param("id");
        const p = db.providers.find((x) => x.id === providerId);
        if (!p) return yield* Effect.fail(notFound("provider not found"));
        const body = yield* decodeBody(UpdateProviderBody, yield* readBody(req));
        if (body.name !== undefined) p.name = body.name;
        if (body.baseUrl !== undefined) p.baseUrl = body.baseUrl;
        if (body.model !== undefined) p.model = body.model;
        if (body.command !== undefined && p.kind === "cli") p.command = body.command;
        if (body.apiKey) p.apiKey = body.apiKey;
        yield* store.save;
        return yield* json(yield* checked(ProviderSchema, publicProvider(p)));
      }),
    );

    yield* add("DELETE", "/api/providers/:id", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const providerId = yield* param("id");
        const p = db.providers.find((x) => x.id === providerId);
        if (!p) return yield* Effect.fail(notFound("provider not found"));
        if (p.builtin)
          return yield* Effect.fail(badRequest("built-in providers cannot be deleted"));
        db.providers = db.providers.filter((x) => x.id !== p.id);
        if (db.activeProviderId === p.id) db.activeProviderId = "simulated";
        yield* store.save;
        return yield* json({ ok: true });
      }),
    );

    // --- Settings / checklist ----------------------------------------------
    yield* add("GET", "/api/settings", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        return yield* json(yield* checked(SettingsSchema, db.settings));
      }),
    );
    yield* add("PUT", "/api/settings", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(SettingsBody, yield* readBody(req));
        db.settings = {
          name: body.name ?? db.settings.name,
          email: body.email ?? db.settings.email,
          workspace: body.workspace ?? db.settings.workspace,
          role: body.role ?? db.settings.role,
        };
        yield* store.save;
        return yield* json(yield* checked(SettingsSchema, db.settings));
      }),
    );

    yield* add("GET", "/api/checklist", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        return yield* json(db.checklist);
      }),
    );
    yield* add("PUT", "/api/checklist", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(ChecklistBody, yield* readBody(req));
        db.checklist = Object.fromEntries(Object.entries(body).map(([k, v]) => [k, Boolean(v)]));
        yield* store.save;
        return yield* json(db.checklist);
      }),
    );

    // --- Rules / knowledge ---------------------------------------------------
    yield* add("GET", "/api/rules", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        return yield* json(yield* checked(Schema.Array(RuleSchema), db.rules));
      }),
    );
    yield* add("POST", "/api/rules", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(CreateRuleBody, yield* readBody(req), "name is required");
        const name = (body.name ?? "").trim();
        if (!name) return yield* Effect.fail(badRequest("name is required"));
        const rule = {
          id: id(),
          name,
          group: (body.group ?? "General").trim() || "General",
          description: (body.description ?? "").trim(),
          enabled: true,
        };
        db.rules.unshift(rule);
        yield* store.save;
        return yield* json(yield* checked(RuleSchema, rule), 201);
      }),
    );
    yield* add("PUT", "/api/rules/:id", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const ruleId = yield* param("id");
        const rule = db.rules.find((r) => r.id === ruleId);
        if (!rule) return yield* Effect.fail(notFound("rule not found"));
        const body = yield* decodeBody(ToggleRuleBody, yield* readBody(req));
        rule.enabled = Boolean(body.enabled);
        yield* store.save;
        return yield* json(yield* checked(RuleSchema, rule));
      }),
    );
    yield* add("DELETE", "/api/rules/:id", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const ruleId = yield* param("id");
        db.rules = db.rules.filter((r) => r.id !== ruleId);
        yield* store.save;
        return yield* json({ ok: true });
      }),
    );

    yield* add("GET", "/api/knowledge", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        return yield* json(yield* checked(Schema.Array(KnowledgeSchema), db.knowledge));
      }),
    );
    yield* add("POST", "/api/knowledge", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(
          CreateKnowledgeBody,
          yield* readBody(req),
          "title is required",
        );
        const title = (body.title ?? "").trim();
        if (!title) return yield* Effect.fail(badRequest("title is required"));
        const entry = {
          id: id(),
          group: (body.group === "Engineering" ? "Engineering" : "Product") as
            | "Product"
            | "Engineering",
          title,
          body: (body.body ?? "").trim(),
        };
        db.knowledge.unshift(entry);
        yield* store.save;
        return yield* json(yield* checked(KnowledgeSchema, entry), 201);
      }),
    );

    // --- Quarantine (derived from finding status) ----------------------------
    yield* add("GET", "/api/quarantine", () =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const items = db.sessions.flatMap((s) =>
          s.findings
            .filter((f) => f.status === "quarantined")
            .map((f) => ({ ...f, sessionId: s.id, sessionTitle: s.title })),
        );
        return yield* json(items);
      }),
    );
    yield* add("PUT", "/api/findings/:id/status", (req) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const body = yield* decodeBody(FindingStatusBody, yield* readBody(req));
        const status = body.status ?? "open";
        if (!["open", "quarantined", "resolved"].includes(status))
          return yield* Effect.fail(badRequest("invalid status"));
        const findingId = yield* param("id");
        for (const s of db.sessions) {
          const f = s.findings.find((x) => x.id === findingId);
          if (f) {
            f.status = status as Finding["status"];
            yield* store.save;
            return yield* json(f);
          }
        }
        return yield* Effect.fail(notFound("finding not found"));
      }),
    );

    // --- Fallbacks ------------------------------------------------------------
    yield* add("*", "/api/*", () => Effect.fail(notFound("not found")));
    yield* add("*", "/*", (req) => serveStatic(new URL(req.url, "http://localhost").pathname));
  }),
);
