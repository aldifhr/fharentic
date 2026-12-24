import {
  closeSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Session } from "@fharentic/shared/types";
import { Cause, Effect, Schema, Stream } from "effect";
import { HttpRouter, type HttpServerRequest, HttpServerResponse } from "effect/http";
import {
  analytics,
  briefTestCases,
  changedFilesFromDiff,
  classifyFinding,
  FEATURES,
  fetchPrChangedFiles,
  gitChangedFiles,
  junitXml,
  planPrCases,
  selectTests,
  triageFindings,
} from "./analysis.js";
import {
  finding,
  id,
  maskedStepValue,
  now,
  planSteps,
  publicProvider,
  type StoredProvider,
  type StoredSession,
  step,
  testCase,
  toolStep,
} from "./domain.js";
import { ApiError, badRequest, notFound } from "./errors.js";
import { assertProviderUrlAllowed, ProviderUrlError } from "./provider-url.js";
import { commandExists, isValidCommand, ProviderRegistry } from "./providers.js";
import { extractBriefUrl, videoFilePath } from "./real-run.js";
import { RunEngine } from "./run-engine.js";
import {
  ActiveProviderBody,
  ChecklistBody,
  CreateKnowledgeBody,
  CreateProviderBody,
  CreateRuleBody,
  CreateSessionBody,
  checked,
  CredentialsBody,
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
  WorkspaceBody,
} from "./schemas.js";
import { Store } from "./store.js";
import { defaultProjectDir, loadSuite, runSuite, summarizeTests } from "./test-service.js";
import { resolveInside } from "./yaml-test.js";

/**
 * HTTP API (Effect HttpRouter). Endpoint paths and JSON shapes are the v1
 * contract the web app uses.
 *
 * Hardening (H1/M5/M6): the server binds loopback only (index.ts); every
 * /api request must carry a loopback Host (DNS-rebinding guard) and, when an
 * Origin header is present, a loopback Origin; mutating requests must send
 * `content-type: application/json` (a cross-site simple request cannot, so
 * this blocks CSRF without a token). Bodies are capped at 1 MB. All writes
 * go through Store.mutate (clone → persist diff → swap on success).
 */

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(serverRoot, "..", "web", "dist");
const MAX_BODY_BYTES = 1_000_000;

const json = (body: unknown, status = 200) =>
  HttpServerResponse.json(body, { status }).pipe(
    Effect.catch(() =>
      Effect.succeed(HttpServerResponse.jsonUnsafe({ error: "internal error" }, { status: 500 })),
    ),
  );

type Handler = (
  req: HttpServerRequest.HttpServerRequest,
) => Effect.Effect<HttpServerResponse.HttpServerResponse, ApiError, HttpRouter.RouteContext>;

const isLoopbackHostname = (hostname: string): boolean => {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return (
    host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "::1"
  );
};

const hostHeaderHostname = (host: string): string => {
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  return host.split(":")[0] ?? "";
};

/** CSRF / DNS-rebinding guard for /api requests; throws ApiError. */
const guardApiRequest = (req: HttpServerRequest.HttpServerRequest): void => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (!pathname.startsWith("/api/") && pathname !== "/api") return;
  const host =
    req.headers.host ??
    (() => {
      try {
        return new URL(req.originalUrl).host;
      } catch {
        return undefined;
      }
    })();
  if (host && !isLoopbackHostname(hostHeaderHostname(host)))
    throw new ApiError(403, "forbidden host");
  const origin = req.headers.origin;
  if (origin) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new ApiError(403, "forbidden origin");
    }
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      !isLoopbackHostname(parsed.hostname)
    )
      throw new ApiError(403, "forbidden origin");
  }
  const method = req.method.toUpperCase();
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const contentType = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json")
      throw new ApiError(415, "content-type must be application/json");
  }
};

/** Wrap a handler: ApiError -> its status/{error}; defects -> 500 JSON (M5). */
const wrap =
  (handler: Handler): Handler =>
  (req) =>
    Effect.try({
      try: () => guardApiRequest(req),
      catch: (e) => (e instanceof ApiError ? e : new ApiError(403, "forbidden")),
    }).pipe(
      Effect.flatMap(() => handler(req)),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.failCause(cause);
        const failure = Cause.findErrorOption(cause);
        if (failure._tag === "Some" && failure.value instanceof ApiError)
          return json({ error: failure.value.message }, failure.value.status);
        // Generic tag only: causes can carry SQL parameters / API keys.
        return Effect.logError("http handler failed with an internal error").pipe(
          Effect.flatMap(() => json({ error: "internal error" }, 500)),
        );
      }),
    );

/** Read a JSON body with a hard 1 MB cap (M6). Empty body becomes {}. */
const readBody = (req: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const declared = Number(req.headers["content-length"] ?? 0);
    if (declared > MAX_BODY_BYTES) return yield* Effect.fail(new ApiError(413, "body too large"));
    const chunks: Uint8Array[] = [];
    let total = 0;
    yield* Stream.runForEach(req.stream, (chunk) =>
      Effect.gen(function* () {
        total += chunk.byteLength;
        if (total > MAX_BODY_BYTES) return yield* Effect.fail(new ApiError(413, "body too large"));
        chunks.push(chunk);
      }),
    ).pipe(
      Effect.catch((e) =>
        e instanceof ApiError ? Effect.fail(e) : Effect.fail(badRequest("invalid request body")),
      ),
    );
    const text = Buffer.concat(chunks).toString("utf8").trim();
    if (!text) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return yield* Effect.fail(badRequest("invalid JSON body"));
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
      return yield* Effect.fail(badRequest("invalid request body"));
    return parsed as Record<string, unknown>;
  });

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".map": "application/json",
  ".txt": "text/plain",
  ".woff2": "font/woff2",
};

const notFoundText = () =>
  HttpServerResponse.text("not found", { status: 404, contentType: "text/plain" });

/**
 * Static web build (M5): only regular files are served; directories and
 * missing assets with an extension are 404; the SPA fallback applies only
 * to extensionless paths. Exported with an injectable dist dir for tests.
 */
export const makeServeStatic =
  (distDir: string) =>
  (urlPath: string): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
    Effect.sync(() => {
      let decoded: string;
      try {
        decoded = decodeURIComponent(urlPath);
      } catch {
        return notFoundText();
      }
      const rel = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
      const file = resolve(distDir, rel);
      if (file !== resolve(distDir) && !file.startsWith(resolve(distDir) + sep))
        return notFoundText();
      const stat = (() => {
        try {
          return statSync(file);
        } catch {
          return null;
        }
      })();
      if (stat?.isFile()) {
        return HttpServerResponse.uint8Array(readFileSync(file), {
          contentType: MIME[extname(file)] ?? "application/octet-stream",
        });
      }
      if (stat) return notFoundText(); // directory or other non-file
      if (extname(rel)) return notFoundText(); // missing asset, not an SPA route
      const index = join(distDir, "index.html");
      const indexStat = (() => {
        try {
          return statSync(index);
        } catch {
          return null;
        }
      })();
      if (!indexStat?.isFile()) {
        return HttpServerResponse.text(
          "Web build not found. Run `npm run build` first, or use `npm run dev`.",
          { status: 503, contentType: "text/plain" },
        );
      }
      return HttpServerResponse.uint8Array(readFileSync(index), {
        contentType: "text/html",
      });
    });

const serveStatic = makeServeStatic(DIST);

/** Strip internal fields (local video filename) before a session reaches the API. */
const publicSession = (session: StoredSession): Session => {
  const { videoPath: _videoPath, ...rest } = session;
  return rest;
};

/** Parse an HTTP Range header against a file size; null = no/invalid range. */
export const parseRange = (
  header: string | undefined,
  size: number,
): { start: number; end: number } | "unsatisfiable" | null => {
  if (!header) return null;
  const match = header.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (match[1] === "" && match[2] === "")) return "unsatisfiable";
  let start: number;
  let end: number;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix <= 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || end < start) return "unsatisfiable";
  return { start, end };
};

/**
 * Preview-video response with Range support (video seek). The session id
 * is validated and the file resolved inside <dataDir>/videos, so path
 * traversal cannot escape. Exported for tests.
 */
export const makeVideoResponse = (
  dataDir: string,
  sessionId: string,
  rangeHeader: string | undefined,
): HttpServerResponse.HttpServerResponse => {
  const file = videoFilePath(dataDir, sessionId);
  const stat = (() => {
    if (!file) return null;
    try {
      return statSync(file);
    } catch {
      return null;
    }
  })();
  if (!file || !stat?.isFile()) {
    return HttpServerResponse.jsonUnsafe({ error: "video not found" }, { status: 404 });
  }
  const size = stat.size;
  const range = parseRange(rangeHeader, size);
  if (range === "unsatisfiable") {
    return HttpServerResponse.uint8Array(new Uint8Array(0), {
      status: 416,
      contentType: "video/webm",
      headers: { "content-range": `bytes */${size}`, "accept-ranges": "bytes" },
    });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  const length = Math.max(0, end - start + 1);
  const buffer = Buffer.alloc(length);
  const fd = openSync(file, "r");
  try {
    if (length) readSync(fd, buffer, 0, length, start);
  } finally {
    closeSync(fd);
  }
  return HttpServerResponse.uint8Array(buffer, {
    status: range ? 206 : 200,
    contentType: "video/webm",
    headers: {
      "accept-ranges": "bytes",
      "cache-control": "private, no-store",
      ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    },
  });
};

// --- Markdown report escaping (L4) -------------------------------------------

const mdInline = (value: string): string =>
  value.replace(/\s*\n\s*/g, " ").replace(/([\\`*_[\]<>|~#])/g, "\\$1");

const mdBlock = (value: string): string =>
  value
    .split("\n")
    .map((line) => {
      let out = line.replace(/([\\`*_[\]<>|~])/g, "\\$1");
      out = out.replace(/^(\s*)([#>\-+])/, "$1\\$2");
      out = out.replace(/^(\s*)(\d+)([.)])(\s)/, "$1$2\\$3$4");
      out = out.replace(/^(\s*)(=+)\s*$/, "$1\\$2");
      return out;
    })
    .join("\n");

const safeFilenameId = (value: string): string =>
  value
    .replace(/[^A-Za-z0-9._-]/g, "-")
    .replace(/^\.+/, "")
    .slice(0, 100) || "session";

export const makeRoutesLive = (projectDir: string = defaultProjectDir()) =>
  HttpRouter.use((router) =>
    Effect.gen(function* () {
      const store = yield* Store;
      const registry = yield* ProviderRegistry;
      const engine = yield* RunEngine;

      const add = (
        method: "GET" | "POST" | "PUT" | "DELETE" | "*",
        path: string,
        handler: Handler,
      ) => router.add(method, path as `/${string}`, wrap(handler));

      const param = (name: string) => HttpRouter.params.pipe(Effect.map((p) => p[name] ?? ""));

      const validateBaseUrl = (baseUrl: string) =>
        Effect.tryPromise({
          try: () => assertProviderUrlAllowed(baseUrl, "best-effort"),
          catch: (e) =>
            e instanceof ProviderUrlError
              ? badRequest(e.message)
              : badRequest("invalid provider baseUrl"),
        });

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

      // --- Workspaces (projects) -----------------------------------------------
      // settings.workspace is the active workspace name and settings.workspaces
      // the known list. A session belongs to exactly one workspace, so every
      // session route below is scoped to the active one.
      const workspaceNames = (settings: { workspace: string; workspaces?: string[] }) => [
        ...new Set([...(settings.workspaces ?? []), settings.workspace].filter(Boolean)),
      ];
      const inWorkspace = (session: { workspace?: string }, settings: { workspace: string }) =>
        !session.workspace || session.workspace === settings.workspace;
      const workspaceList = (settings: { workspace: string; workspaces?: string[] }) => ({
        workspaces: workspaceNames(settings),
        current: settings.workspace,
      });
      /** Planner/AI-check callbacks for one run, bound to a provider. */
      const runOptionsFor = (provider: StoredProvider | undefined) =>
        provider
          ? {
              planner: (p: string) =>
                registry
                  .forProvider(provider)
                  .plan(provider, p)
                  .pipe(Effect.map((r) => r.steps)),
              ask: (p: string) => registry.forProvider(provider).ask(provider, p),
            }
          : {};

      yield* add("GET", "/api/workspaces", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          return yield* json(workspaceList(db.settings));
        }),
      );

      yield* add("POST", "/api/workspaces", (req) =>
        Effect.gen(function* () {
          const body = yield* decodeBody(WorkspaceBody, yield* readBody(req), "name is required");
          const name = (body.name ?? "").trim();
          if (!name) return yield* Effect.fail(badRequest("name is required"));
          const settings = yield* store.mutate((draft) => {
            const names = workspaceNames(draft.settings);
            draft.settings.workspaces = names.includes(name) ? names : [...names, name];
            draft.settings.workspace = name;
            return draft.settings;
          });
          return yield* json(workspaceList(settings), 201);
        }),
      );

      yield* add("PUT", "/api/workspaces/active", (req) =>
        Effect.gen(function* () {
          const body = yield* decodeBody(WorkspaceBody, yield* readBody(req), "name is required");
          const name = (body.name ?? "").trim();
          const settings = yield* store.mutate((draft) => {
            const names = workspaceNames(draft.settings);
            if (!name || !names.includes(name)) throw notFound("workspace not found");
            draft.settings.workspace = name;
            draft.settings.workspaces = names;
            return draft.settings;
          });
          return yield* json(workspaceList(settings));
        }),
      );

      yield* add("DELETE", "/api/workspaces/:name", (req) =>
        Effect.gen(function* () {
          yield* readBody(req);
          const name = yield* param("name");
          const settings = yield* store.mutate((draft) => {
            const names = workspaceNames(draft.settings);
            if (!names.includes(name)) throw notFound("workspace not found");
            if (names.length <= 1) throw badRequest("the last workspace cannot be deleted");
            const hasSessions = draft.sessions.some((s) => (s.workspace || "") === name);
            if (hasSessions) throw badRequest("workspace still has sessions");
            draft.settings.workspaces = names.filter((n) => n !== name);
            if (draft.settings.workspace === name)
              draft.settings.workspace = draft.settings.workspaces[0];
            return draft.settings;
          });
          return yield* json(workspaceList(settings));
        }),
      );

      // --- Sessions -----------------------------------------------------------
      yield* add("GET", "/api/sessions", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const sessions = db.sessions
            .filter((s) => inWorkspace(s, db.settings))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          return yield* json(
            yield* checked(Schema.Array(SessionSchema), sessions.map(publicSession)),
          );
        }),
      );

      yield* add("POST", "/api/sessions", (req) =>
        Effect.gen(function* () {
          const body = yield* decodeBody(
            CreateSessionBody,
            yield* readBody(req),
            "prompt is required",
          );
          const prompt = (body.prompt ?? "").trim();
          if (!prompt) return yield* Effect.fail(badRequest("prompt is required"));
          const db = yield* store.db;
          const requestedId = body.providerId?.trim() ? body.providerId : db.activeProviderId;
          const provider = db.providers.find((p) => p.id === requestedId);
          if (!provider) return yield* Effect.fail(notFound("provider not found"));
          // A model typed in the composer overrides the provider's saved one
          // for this session (and for its planning call).
          const chosenModel = body.model?.trim() ?? "";
          const planProvider = chosenModel ? { ...provider, model: chosenModel } : provider;
          // A URL in the brief means a real Playwright run; no URL keeps the
          // honestly-labelled simulation. Blocked URLs (file://, embedded
          // credentials, metadata) are rejected outright.
          const briefUrl = extractBriefUrl(prompt);
          if (briefUrl.kind === "blocked") {
            return yield* Effect.fail(badRequest(briefUrl.reason));
          }
          const real = briefUrl.kind === "ok";
          // Create the session immediately and plan in the background, so the
          // UI opens the session instead of waiting on the LLM/CLI. Simulated
          // runs already have keyword-planned steps to show while planning.
          const steps = real
            ? [step(`Planning with ${provider.name}`, "The agent is planning the run steps.")]
            : planSteps(prompt);
          const session: StoredSession = {
            id: id(),
            title: prompt.length > 56 ? `${prompt.slice(0, 56)}…` : prompt,
            prompt,
            platform: body.platform ?? "Web",
            mode: body.mode ?? "Explore",
            status: "running",
            simulated: !real,
            providerName: provider.name,
            model: chosenModel || provider.model || "—",
            workspace: db.settings.workspace,
            createdAt: now(),
            updatedAt: now(),
            durationSec: 0,
            charter: body.charter ?? prompt,
            notes: "",
            script: body.script ?? "",
            steps,
            testCases: real
              ? briefTestCases(prompt).map((c) => testCase(c.title, "untested", [], c.kind))
              : [
                  testCase("Main flow completes without error", "untested", [], "main-flow"),
                  testCase("Invalid input shows a clear message", "untested", [], "invalid-input"),
                  testCase("Empty state offers a next action", "untested", [], "empty-state"),
                  testCase("Double submit is prevented", "untested", [], "double-submit"),
                ],
            findings: [],
            messages: [{ id: id(), role: "user", text: prompt, at: now() }],
            summary: "",
            ...(real ? { targetUrl: briefUrl.url } : {}),
            runMode: real ? "real" : "simulated",
            video: null,
            videoPath: null,
            consoleLogs: [],
            networkLogs: [],
          };
          const created = yield* store.mutate((draft) => {
            draft.sessions.unshift(structuredClone(session));
            return session;
          });
          // Background planning: update the steps (or drop the placeholder for
          // programmed exploration), then start the run. A failed plan still
          // starts the run with what the session already has.
          const planner = registry.forProvider(planProvider);
          yield* Effect.forkDetach(
            Effect.gen(function* () {
              const planned = yield* planner.plan(planProvider, prompt);
              yield* store.mutate((draft) => {
                const current = draft.sessions.find((s) => s.id === created.id);
                if (!current) return;
                if (planned.steps) current.steps = planned.steps;
                else if (real) current.steps = [];
                if (planned.planNote) {
                  current.messages.push({
                    id: id(),
                    role: "agent",
                    text: planned.planNote,
                    at: now(),
                  });
                }
                current.updatedAt = now();
              });
              yield* engine.start(created.id, runOptionsFor(provider));
            }).pipe(Effect.catchCause(() => Effect.logError("session planning failed"))),
          );
          return yield* json(yield* checked(SessionSchema, publicSession(created)), 201);
        }),
      );

      yield* add("GET", "/api/sessions/:id", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const sessionId = yield* param("id");
          const session = db.sessions.find(
            (s) => s.id === sessionId && inWorkspace(s, db.settings),
          );
          if (!session) return yield* Effect.fail(notFound("session not found"));
          return yield* json(yield* checked(SessionSchema, publicSession(session)));
        }),
      );

      yield* add("DELETE", "/api/sessions/:id", (req) =>
        Effect.gen(function* () {
          yield* readBody(req);
          const sessionId = yield* param("id");
          yield* store.mutate((draft) => {
            const session = draft.sessions.find(
              (s) => s.id === sessionId && inWorkspace(s, draft.settings),
            );
            if (!session) throw notFound("session not found");
            // Nested rows (steps, test cases, findings, messages, logs) are
            // deleted by the store's diff because they live under the session.
            draft.sessions = draft.sessions.filter((s) => s.id !== sessionId);
          });
          // Best-effort: drop the preview video and screenshot of the run too.
          const video = videoFilePath(dirname(store.dbFile), sessionId);
          if (video) {
            try {
              unlinkSync(video);
            } catch {
              // No recording on disk (simulated run or already gone).
            }
          }
          try {
            unlinkSync(join(dirname(store.dbFile), "screenshots", `${sessionId}.png`));
          } catch {
            // No screenshot on disk.
          }
          try {
            const shotDir = join(dirname(store.dbFile), "screenshots");
            for (const name of readdirSync(shotDir)) {
              if (name.startsWith(`${sessionId}-`) && name.endsWith(".png")) {
                unlinkSync(join(shotDir, name));
              }
            }
          } catch {
            // No per-step screenshots on disk.
          }
          return yield* json({ ok: true });
        }),
      );

      // Preview video of the latest real run (Range = seek). Same CSRF/Host
      // guard as every /api route via wrap(); traversal-proof file lookup.
      yield* add("GET", "/api/sessions/:id/video", (req) =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const sessionId = yield* param("id");
          const session = db.sessions.find(
            (s) => s.id === sessionId && inWorkspace(s, db.settings),
          );
          if (!session?.video) return yield* Effect.fail(notFound("video not found"));
          return makeVideoResponse(dirname(store.dbFile), sessionId, req.headers.range);
        }),
      );

      // Screenshot of the run (or one step via ?step=<stepId>), stored next
      // to the database (same guards as the video: workspace-scoped lookup,
      // step must belong to the session, no path from the client).
      yield* add("GET", "/api/sessions/:id/screenshot", (req) =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const sessionId = yield* param("id");
          const session = db.sessions.find(
            (s) => s.id === sessionId && inWorkspace(s, db.settings),
          );
          if (!session) return yield* Effect.fail(notFound("session not found"));
          let fileName = `${sessionId}.png`;
          const stepId = new URL(req.url, "http://localhost").searchParams.get("step");
          if (stepId) {
            if (!/^[A-Za-z0-9-]+$/.test(stepId) || !session.steps.some((s) => s.id === stepId)) {
              return yield* Effect.fail(notFound("screenshot not found"));
            }
            fileName = `${sessionId}-${stepId}.png`;
          }
          const file = join(dirname(store.dbFile), "screenshots", fileName);
          let info: ReturnType<typeof statSync> | null = null;
          try {
            info = statSync(file);
          } catch {
            info = null;
          }
          if (!info?.isFile()) return yield* Effect.fail(notFound("screenshot not found"));
          return HttpServerResponse.uint8Array(readFileSync(file), {
            contentType: "image/png",
            headers: { "cache-control": "private, no-store" },
          });
        }),
      );

      yield* add("POST", "/api/sessions/:id/messages", (req) =>
        Effect.gen(function* () {
          const sessionId = yield* param("id");
          const body = yield* decodeBody(MessageBody, yield* readBody(req), "text is required");
          const text = (body.text ?? "").trim();
          if (!text) return yield* Effect.fail(badRequest("text is required"));
          const briefUrl = extractBriefUrl(text);
          if (briefUrl.kind === "blocked") {
            return yield* Effect.fail(badRequest(briefUrl.reason));
          }
          const session = yield* store.mutate((draft) => {
            const found = draft.sessions.find(
              (s) => s.id === sessionId && inWorkspace(s, draft.settings),
            );
            if (!found) throw notFound("session not found");
            found.messages.push({ id: id(), role: "user", text, at: now() });
            // A URL in the follow-up (re)targets a real run; a real session
            // re-runs against its stored target and overwrites the video.
            // Only simulated follow-ups append placeholder steps.
            if (briefUrl.kind === "ok") {
              found.targetUrl = briefUrl.url;
              found.runMode = "real";
              found.simulated = false;
            }
            const real = found.runMode === "real" && Boolean(found.targetUrl);
            if (!real)
              found.steps.push(
                step(
                  `Read the follow-up: ${text.length > 48 ? `${text.slice(0, 48)}…` : text}`,
                  "Re-check the requested area and update findings.",
                ),
                toolStep("Check that the follow-up area behaves as expected", "assert", {
                  detail: "Merge new observations into the report.",
                  target: "main (Follow-up area)",
                }),
              );
            found.status = "running";
            found.updatedAt = now();
            return found;
          });
          const db = yield* store.db;
          const provider = db.providers.find((p) => p.id === db.activeProviderId) ?? db.providers[0];
          yield* engine.start(session.id, runOptionsFor(provider));
          return yield* json(yield* checked(SessionSchema, publicSession(session)));
        }),
      );

      // Re-run a real session with credentials supplied from the UI. The
      // values live only in memory for this run: no message, note or row in
      // the database ever contains the password.
      yield* add("POST", "/api/sessions/:id/credentials", (req) =>
        Effect.gen(function* () {
          const sessionId = yield* param("id");
          const body = yield* decodeBody(
            CredentialsBody,
            yield* readBody(req),
            "password is required",
          );
          const username = (body.username ?? "").trim();
          const password = body.password ?? "";
          if (!password) return yield* Effect.fail(badRequest("password is required"));
          const db = yield* store.db;
          const session = db.sessions.find(
            (s) => s.id === sessionId && inWorkspace(s, db.settings),
          );
          if (!session) return yield* Effect.fail(notFound("session not found"));
          if (!session.targetUrl)
            return yield* Effect.fail(badRequest("this session has no target URL"));
          const provider =
            db.providers.find((p) => p.id === db.activeProviderId) ?? db.providers[0];
          yield* engine.start(sessionId, {
            ...runOptionsFor(provider),
            credentials: { ...(username ? { username } : {}), password },
          });
          return yield* json({ ok: true });
        }),
      );

      yield* add("PUT", "/api/sessions/:id/test-cases/:tcId", (req) =>
        Effect.gen(function* () {
          const sessionId = yield* param("id");
          const tcId = yield* param("tcId");
          const body = yield* decodeBody(TestCaseBody, yield* readBody(req), "invalid status");
          const tc = yield* store.mutate((draft) => {
            const session = draft.sessions.find(
              (s) => s.id === sessionId && inWorkspace(s, draft.settings),
            );
            const found = session?.testCases.find((t) => t.id === tcId);
            if (!session || !found) throw notFound("test case not found");
            if (body.status !== undefined) found.status = body.status;
            if (body.note !== undefined) found.note = body.note;
            session.updatedAt = now();
            return found;
          });
          return yield* json(tc);
        }),
      );

      yield* add("PUT", "/api/sessions/:id/meta", (req) =>
        Effect.gen(function* () {
          const sessionId = yield* param("id");
          const body = yield* decodeBody(MetaBody, yield* readBody(req));
          const session = yield* store.mutate((draft) => {
            const found = draft.sessions.find(
              (s) => s.id === sessionId && inWorkspace(s, draft.settings),
            );
            if (!found) throw notFound("session not found");
            if (body.charter !== undefined) found.charter = body.charter;
            if (body.notes !== undefined) found.notes = body.notes;
            if (body.script !== undefined) found.script = body.script;
            found.updatedAt = now();
            return found;
          });
          return yield* json(yield* checked(SessionSchema, publicSession(session)));
        }),
      );

      yield* add("POST", "/api/sessions/:id/findings", (req) =>
        Effect.gen(function* () {
          const sessionId = yield* param("id");
          const body = yield* decodeBody(FindingBody, yield* readBody(req), "title is required");
          const title = (body.title ?? "").trim();
          if (!title) return yield* Effect.fail(badRequest("title is required"));
          const created = yield* store.mutate((draft) => {
            const session = draft.sessions.find(
              (s) => s.id === sessionId && inWorkspace(s, draft.settings),
            );
            if (!session) throw notFound("session not found");
            const f = finding(
              title,
              body.severity ?? "medium",
              body.area?.trim() || "General",
              body.description ?? "",
            );
            f.repro = body.repro ?? f.repro;
            f.expected = body.expected ?? "";
            f.actual = body.actual ?? f.actual;
            f.evidence = body.evidence ?? "";
            session.findings.unshift(f);
            session.updatedAt = now();
            return f;
          });
          return yield* json(created, 201);
        }),
      );

      yield* add("GET", "/api/sessions/:id/report.md", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const sessionId = yield* param("id");
          const s = db.sessions.find(
            (x) => x.id === sessionId && inWorkspace(x, db.settings),
          );
          if (!s) return yield* Effect.fail(notFound("session not found"));
          const md = [
            `# ${mdInline(s.title)}`,
            "",
            `- Platform: ${s.platform} · Status: ${s.status} · Run mode: ${s.runMode ?? (s.simulated ? "simulated" : "real")}`,
            ...(s.targetUrl ? [`- Target: ${mdInline(s.targetUrl)}`] : []),
            ...(s.video
              ? [`- Preview video: ${s.video.url} (${s.video.durationSec}s, stored locally)`]
              : []),
            `- Console entries: ${s.consoleLogs?.length ?? 0} · Network requests: ${s.networkLogs?.length ?? 0}`,
            `- Charter: ${mdInline(s.charter)}`,
            "",
            "## Summary",
            s.summary ? mdBlock(s.summary) : "(run not finished)",
            "",
            `## Agent steps (${s.runMode ?? (s.simulated ? "simulated" : "real")} run)`,
            ...(s.steps.length
              ? s.steps.map((step, i) => {
                  const value = maskedStepValue(step);
                  const parts = [
                    `${i + 1}. [${step.status}] ${mdInline(step.action ?? step.label)}` +
                      (step.tool ? ` (${step.tool})` : ""),
                    ...(step.target ? [`target: ${mdInline(step.target)}`] : []),
                    ...(value !== undefined ? [`value: ${mdInline(value)}`] : []),
                    ...(step.result ? [`result: ${mdInline(step.result)}`] : []),
                    ...(step.offsetMs !== undefined ? [`offset: ${step.offsetMs}ms`] : []),
                    ...(step.problem ? ["problem: yes"] : []),
                  ];
                  return parts.join(" — ");
                })
              : ["(no steps recorded)"]),
            "",
            "## Test cases",
            ...s.testCases.map(
              (t) =>
                `- [${t.status}] ${mdInline(t.title)}${t.note ? ` — ${mdInline(t.note)}` : ""}`,
            ),
            "",
            "## Findings",
            ...s.findings.flatMap((f) => [
              `### [${f.severity}] ${mdInline(f.title)} (${mdInline(f.area)})`,
              "",
              mdBlock(f.description),
              "",
              "**Steps to reproduce**",
              mdBlock(f.repro),
              "",
              `**Expected:** ${mdInline(f.expected)}`,
              `**Actual:** ${mdInline(f.actual)}`,
              f.evidence ? `**Evidence:** ${mdInline(f.evidence)}` : "",
              "",
            ]),
            "## Console errors",
            ...((s.consoleLogs ?? []).filter((l) => l.level === "error").length
              ? (s.consoleLogs ?? [])
                  .filter((l) => l.level === "error")
                  .map((l) => `- [${l.offsetMs}ms] ${mdInline(l.text)}`)
              : ["(none captured)"]),
            "",
            "## Failed network requests",
            ...((s.networkLogs ?? []).filter((l) => l.status !== null && l.status >= 400).length
              ? (s.networkLogs ?? [])
                  .filter((l) => l.status !== null && l.status >= 400)
                  .map(
                    (l) =>
                      `- [${l.offsetMs}ms] ${l.method} ${mdInline(l.url)} → ${l.status} (${l.durationMs}ms)`,
                  )
              : ["(none captured)"]),
            "",
            s.notes ? `## Notes\n${mdBlock(s.notes)}` : "",
          ].join("\n");
          return HttpServerResponse.text(md, {
            contentType: "text/markdown; charset=utf-8",
            headers: {
              "content-disposition": `attachment; filename="fharentic-${safeFilenameId(s.id)}-report.md"`,
            },
          });
        }),
      );

      // --- Providers ----------------------------------------------------------
      yield* add("GET", "/api/providers", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          // L1: compute installed status without mutating the working set.
          const providers = yield* Effect.all(
            db.providers.map((p) =>
              p.kind === "cli"
                ? commandExists(p.command).pipe(
                    Effect.map((installed) => ({ ...publicProvider(p), installed })),
                  )
                : Effect.succeed(publicProvider(p)),
            ),
          );
          return yield* json({
            providers: yield* checked(Schema.Array(ProviderSchema), providers),
            activeProviderId: db.activeProviderId,
          });
        }),
      );

      yield* add("POST", "/api/providers", (req) =>
        Effect.gen(function* () {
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
          yield* validateBaseUrl(baseUrl);
          const provider: StoredProvider = {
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
          const created = yield* store.mutate((draft) => {
            draft.providers.push(structuredClone(provider));
            return provider;
          });
          return yield* json(yield* checked(ProviderSchema, publicProvider(created)), 201);
        }),
      );

      yield* add("PUT", "/api/providers/active", (req) =>
        Effect.gen(function* () {
          const body = yield* decodeBody(ActiveProviderBody, yield* readBody(req));
          const activeProviderId = yield* store.mutate((draft) => {
            const p = draft.providers.find((x) => x.id === body.providerId);
            if (!p) throw notFound("provider not found");
            if (body.model !== undefined) p.model = body.model;
            draft.activeProviderId = p.id;
            return draft.activeProviderId;
          });
          return yield* json({ activeProviderId });
        }),
      );

      yield* add("POST", "/api/providers/:id/test", (req) =>
        Effect.gen(function* () {
          yield* readBody(req); // enforce body cap; content is ignored
          const db = yield* store.db;
          const providerId = yield* param("id");
          const p = db.providers.find((x) => x.id === providerId);
          if (!p) return yield* Effect.fail(notFound("provider not found"));
          const result = yield* registry.forProvider(p).test(p);
          if (result.installed !== undefined) {
            yield* store.mutate((draft) => {
              const found = draft.providers.find((x) => x.id === providerId);
              if (found) found.installed = result.installed ?? null;
            });
          }
          return yield* json({ ok: result.ok, detail: result.detail });
        }),
      );

      yield* add("GET", "/api/providers/:id/models", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const providerId = yield* param("id");
          const p = db.providers.find((x) => x.id === providerId);
          if (!p) return yield* Effect.fail(notFound("provider not found"));
          const models = yield* registry.forProvider(p).listModels(p);
          return yield* json({ models });
        }),
      );

      yield* add("PUT", "/api/providers/:id", (req) =>
        Effect.gen(function* () {
          const providerId = yield* param("id");
          const body = yield* decodeBody(UpdateProviderBody, yield* readBody(req));
          const db = yield* store.db;
          const existing = db.providers.find((x) => x.id === providerId);
          if (!existing) return yield* Effect.fail(notFound("provider not found"));
          if (body.name !== undefined && !body.name.trim())
            return yield* Effect.fail(badRequest("name is required"));
          if (existing.kind === "custom" && body.baseUrl !== undefined) {
            if (!body.baseUrl.trim()) return yield* Effect.fail(badRequest("baseUrl is required"));
            yield* validateBaseUrl(body.baseUrl.trim());
          }
          if (
            existing.kind === "cli" &&
            body.command !== undefined &&
            !isValidCommand(body.command.trim())
          )
            return yield* Effect.fail(badRequest("invalid command"));
          const updated = yield* store.mutate((draft) => {
            const p = draft.providers.find((x) => x.id === providerId);
            if (!p) throw notFound("provider not found");
            if (body.name !== undefined) p.name = body.name.trim();
            if (body.model !== undefined) p.model = body.model.trim();
            if (p.kind === "custom") {
              if (body.baseUrl !== undefined) p.baseUrl = body.baseUrl.trim();
              if (body.apiKey) p.apiKey = body.apiKey;
            }
            if (p.kind === "cli" && body.command !== undefined) p.command = body.command.trim();
            return p;
          });
          return yield* json(yield* checked(ProviderSchema, publicProvider(updated)));
        }),
      );

      yield* add("DELETE", "/api/providers/:id", (req) =>
        Effect.gen(function* () {
          yield* readBody(req);
          const providerId = yield* param("id");
          yield* store.mutate((draft) => {
            const p = draft.providers.find((x) => x.id === providerId);
            if (!p) throw notFound("provider not found");
            if (p.builtin) throw badRequest("built-in providers cannot be deleted");
            draft.providers = draft.providers.filter((x) => x.id !== p.id);
            if (draft.activeProviderId === p.id)
              draft.activeProviderId = draft.providers[0]?.id ?? "";
          });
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
          const body = yield* decodeBody(SettingsBody, yield* readBody(req));
          const settings = yield* store.mutate((draft) => {
            const nextWorkspace = body.workspace?.trim();
            draft.settings.name = body.name ?? draft.settings.name;
            draft.settings.email = body.email ?? draft.settings.email;
            draft.settings.role = body.role ?? draft.settings.role;
            if (nextWorkspace && nextWorkspace !== draft.settings.workspace) {
              const names = workspaceNames(draft.settings);
              if (names.includes(nextWorkspace)) {
                // Typing an existing workspace name switches to it.
                draft.settings.workspace = nextWorkspace;
              } else {
                // A new name renames the current workspace; its sessions move.
                const previous = draft.settings.workspace;
                for (const s of draft.sessions) {
                  if (!s.workspace || s.workspace === previous) s.workspace = nextWorkspace;
                }
                draft.settings.workspaces = names.map((n) =>
                  n === previous ? nextWorkspace : n,
                );
                draft.settings.workspace = nextWorkspace;
              }
            }
            draft.settings.workspaces = workspaceNames(draft.settings);
            return draft.settings;
          });
          return yield* json(yield* checked(SettingsSchema, settings));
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
          const body = yield* decodeBody(ChecklistBody, yield* readBody(req));
          const checklist = yield* store.mutate((draft) => {
            draft.checklist = Object.fromEntries(
              Object.entries(body).filter(([, value]) => value !== undefined),
            );
            return draft.checklist;
          });
          return yield* json(checklist);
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
          const created = yield* store.mutate((draft) => {
            draft.rules.unshift(structuredClone(rule));
            return rule;
          });
          return yield* json(yield* checked(RuleSchema, created), 201);
        }),
      );
      yield* add("PUT", "/api/rules/:id", (req) =>
        Effect.gen(function* () {
          const ruleId = yield* param("id");
          const body = yield* decodeBody(ToggleRuleBody, yield* readBody(req));
          const rule = yield* store.mutate((draft) => {
            const found = draft.rules.find((r) => r.id === ruleId);
            if (!found) throw notFound("rule not found");
            found.enabled = body.enabled;
            return found;
          });
          return yield* json(yield* checked(RuleSchema, rule));
        }),
      );
      yield* add("DELETE", "/api/rules/:id", (req) =>
        Effect.gen(function* () {
          yield* readBody(req);
          const ruleId = yield* param("id");
          yield* store.mutate((draft) => {
            if (!draft.rules.some((r) => r.id === ruleId)) throw notFound("rule not found");
            draft.rules = draft.rules.filter((r) => r.id !== ruleId);
          });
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
          const body = yield* decodeBody(
            CreateKnowledgeBody,
            yield* readBody(req),
            "title is required",
          );
          const title = (body.title ?? "").trim();
          if (!title) return yield* Effect.fail(badRequest("title is required"));
          const entry = {
            id: id(),
            group: body.group ?? "Product",
            title,
            body: (body.body ?? "").trim(),
          };
          const created = yield* store.mutate((draft) => {
            draft.knowledge.unshift(structuredClone(entry));
            return entry;
          });
          return yield* json(yield* checked(KnowledgeSchema, created), 201);
        }),
      );

      // --- Quarantine (derived from finding status) ----------------------------
      yield* add("GET", "/api/quarantine", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const items = db.sessions
            .filter((s) => inWorkspace(s, db.settings))
            .flatMap((s) =>
              s.findings
                .filter((f) => f.status === "quarantined")
                .map((f) => ({ ...f, sessionId: s.id, sessionTitle: s.title })),
            );
          return yield* json(items);
        }),
      );
      yield* add("PUT", "/api/findings/:id/status", (req) =>
        Effect.gen(function* () {
          const findingId = yield* param("id");
          const body = yield* decodeBody(FindingStatusBody, yield* readBody(req), "invalid status");
          const updated = yield* store.mutate((draft) => {
            for (const s of draft.sessions.filter((x) => inWorkspace(x, draft.settings))) {
              const f = s.findings.find((x) => x.id === findingId);
              if (f) {
                f.status = body.status;
                return f;
              }
            }
            throw notFound("finding not found");
          });
          return yield* json(updated);
        }),
      );

      // --- Clone features: YAML tests, selection, triage, PR, analytics -------
      const suite = () => loadSuite(projectDir, dirname(store.dbFile));

      yield* add("GET", "/api/features", () => json(FEATURES));

      yield* add("GET", "/api/tests", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const s = suite();
          return yield* json({
            tests: summarizeTests(s, db.quarantinedTestIds ?? []),
            modules: s.modules.map((m) => ({ id: m.id, path: m.path, description: m.description })),
            errors: s.errors,
          });
        }),
      );

      yield* add("POST", "/api/tests/run", (req) =>
        Effect.gen(function* () {
          const body = yield* readBody(req);
          const ids = Array.isArray(body.ids)
            ? body.ids.filter((x): x is string => typeof x === "string")
            : undefined;
          const record = yield* Effect.tryPromise({
            try: () =>
              runSuite(store, suite(), {
                ...(ids?.length ? { ids } : {}),
                ...(typeof body.target === "string" ? { target: body.target } : {}),
                ...(typeof body.environment === "string" ? { environment: body.environment } : {}),
                ...(typeof body.parallelism === "number" ? { parallelism: body.parallelism } : {}),
              }),
            catch: (e) => badRequest(e instanceof Error ? e.message : "test run failed"),
          });
          return yield* json(record, 201);
        }),
      );

      yield* add("GET", "/api/test-runs", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          return yield* json(db.testRuns ?? []);
        }),
      );

      yield* add("GET", "/api/test-runs/:id/junit", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const runId = yield* param("id");
          const run = (db.testRuns ?? []).find((r) => r.id === runId);
          if (!run) return yield* Effect.fail(notFound("test run not found"));
          return HttpServerResponse.text(junitXml(run), {
            contentType: "application/xml; charset=utf-8",
            headers: {
              "content-disposition": `attachment; filename="fharentic-${safeFilenameId(run.id)}.junit.xml"`,
            },
          });
        }),
      );

      yield* add("GET", "/api/test-runs/:id/json", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const runId = yield* param("id");
          const run = (db.testRuns ?? []).find((r) => r.id === runId);
          if (!run) return yield* Effect.fail(notFound("test run not found"));
          return yield* json(run);
        }),
      );

      yield* add("PUT", "/api/tests/:id/quarantine", (req) =>
        Effect.gen(function* () {
          const testId = yield* param("id");
          const body = yield* readBody(req);
          if (typeof body.quarantined !== "boolean")
            return yield* Effect.fail(badRequest("quarantined (boolean) is required"));
          const s = suite();
          if (!s.tests.some((t) => t.id === testId))
            return yield* Effect.fail(notFound("test not found"));
          const quarantined = body.quarantined;
          yield* store.mutate((draft) => {
            const current = new Set(draft.quarantinedTestIds ?? []);
            if (quarantined) current.add(testId);
            else current.delete(testId);
            draft.quarantinedTestIds = [...current];
          });
          return yield* json({ id: testId, quarantined });
        }),
      );

      yield* add("POST", "/api/test-selection", (req) =>
        Effect.gen(function* () {
          const body = yield* readBody(req);
          const dryRun = body.dryRun !== false;
          let changedFiles: string[];
          if (typeof body.diffText === "string" && body.diffText.trim()) {
            changedFiles = changedFilesFromDiff(body.diffText);
          } else {
            const repoPath =
              typeof body.repoPath === "string" && body.repoPath.trim()
                ? body.repoPath
                : projectDir;
            changedFiles = yield* Effect.tryPromise({
              try: () => gitChangedFiles(repoPath),
              catch: () => badRequest("could not read git diff from repoPath"),
            });
          }
          const selection = selectTests(suite().tests, changedFiles, dryRun);
          if (!dryRun && selection.selected.length) {
            const record = yield* Effect.tryPromise({
              try: () => runSuite(store, suite(), { ids: selection.selected.map((x) => x.testId) }),
              catch: (e) => badRequest(e instanceof Error ? e.message : "test run failed"),
            });
            return yield* json({ ...selection, run: record });
          }
          return yield* json(selection);
        }),
      );

      yield* add("PUT", "/api/findings/:id/classification", (req) =>
        Effect.gen(function* () {
          const findingId = yield* param("id");
          const body = yield* readBody(req);
          const allowed = ["application", "test-authorship", "test-setup", "infrastructure"];
          if (typeof body.classification !== "string" || !allowed.includes(body.classification))
            return yield* Effect.fail(
              badRequest(`classification must be one of: ${allowed.join(", ")}`),
            );
          const classification = body.classification as (typeof allowed)[number];
          const updated = yield* store.mutate((draft) => {
            for (const s of draft.sessions.filter((x) => inWorkspace(x, draft.settings))) {
              const f = s.findings.find((x) => x.id === findingId);
              if (f) {
                f.classification = classification as typeof f.classification;
                return f;
              }
            }
            throw notFound("finding not found");
          });
          return yield* json(updated);
        }),
      );

      yield* add("POST", "/api/findings/:id/working-as-intended", (req) =>
        Effect.gen(function* () {
          const findingId = yield* param("id");
          const body = yield* readBody(req);
          const result = yield* store.mutate((draft) => {
            for (const s of draft.sessions.filter((x) => inWorkspace(x, draft.settings))) {
              const f = s.findings.find((x) => x.id === findingId);
              if (f) {
                f.status = "resolved";
                const entry = {
                  id: id(),
                  group: "Product" as const,
                  title: `Working as intended: ${f.title}`,
                  body:
                    (typeof body.note === "string" && body.note.trim()
                      ? `${body.note.trim()}\n\n`
                      : "") +
                    `Dismissed as working as intended. Area: ${f.area}. ` +
                    `Expected: ${f.expected} Actual: ${f.actual}`,
                };
                draft.knowledge.unshift(entry);
                return { finding: f, knowledge: entry };
              }
            }
            throw notFound("finding not found");
          });
          return yield* json(result, 201);
        }),
      );

      yield* add("POST", "/api/triage", (req) =>
        Effect.gen(function* () {
          const body = yield* readBody(req);
          const db = yield* store.db;
          const sessionId = typeof body.sessionId === "string" ? body.sessionId : null;
          const scoped = db.sessions.filter((s) => inWorkspace(s, db.settings));
          const sessions = sessionId ? scoped.filter((s) => s.id === sessionId) : scoped;
          if (sessionId && !sessions.length)
            return yield* Effect.fail(notFound("session not found"));
          const findings = sessions.flatMap((s) =>
            s.findings.map((f) => ({
              ...f,
              classification: f.classification ?? classifyFinding(f),
              sessionId: s.id,
            })),
          );
          const targetUrl = sessions.find((s) => s.targetUrl)?.targetUrl ?? null;
          return yield* json({
            groups: triageFindings(findings, targetUrl),
            note: "Proposals are text only. Apply one with POST /api/triage/apply and approved: true.",
          });
        }),
      );

      yield* add("POST", "/api/triage/apply", (req) =>
        Effect.gen(function* () {
          const body = yield* readBody(req);
          if (body.approved !== true)
            return yield* Effect.fail(
              badRequest("triage apply needs explicit approval: { approved: true }"),
            );
          const path = typeof body.path === "string" ? body.path : "";
          const content = typeof body.content === "string" ? body.content : "";
          if (!path || !content)
            return yield* Effect.fail(badRequest("path and content are required"));
          const file = yield* Effect.try({
            try: () => resolveInside(projectDir, path),
            catch: (e) => badRequest(e instanceof Error ? e.message : "invalid path"),
          });
          yield* Effect.try({
            try: () => {
              mkdirSync(dirname(file), { recursive: true });
              writeFileSync(file, content, { flag: "wx" });
            },
            catch: () =>
              badRequest("could not write the file (it may already exist; refusing to overwrite)"),
          });
          return yield* json({ ok: true, path }, 201);
        }),
      );

      yield* add("GET", "/api/schedules", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          return yield* json(db.schedules ?? []);
        }),
      );

      yield* add("POST", "/api/schedules", (req) =>
        Effect.gen(function* () {
          const body = yield* readBody(req);
          const name = typeof body.name === "string" ? body.name.trim() : "";
          const intervalMinutes =
            typeof body.intervalMinutes === "number" ? body.intervalMinutes : 0;
          if (!name || intervalMinutes < 1)
            return yield* Effect.fail(badRequest("name and intervalMinutes (>= 1) are required"));
          const schedule = {
            id: id(),
            name,
            intervalMinutes,
            testIds: Array.isArray(body.testIds)
              ? body.testIds.filter((x): x is string => typeof x === "string")
              : [],
            enabled: body.enabled !== false,
            createdAt: now(),
            lastRunAt: null,
            nextRunAt: new Date(Date.now() + intervalMinutes * 60_000).toISOString(),
          };
          const created = yield* store.mutate((draft) => {
            draft.schedules = [...(draft.schedules ?? []), schedule];
            return schedule;
          });
          return yield* json(created, 201);
        }),
      );

      yield* add("DELETE", "/api/schedules/:id", (req) =>
        Effect.gen(function* () {
          yield* readBody(req);
          const scheduleId = yield* param("id");
          yield* store.mutate((draft) => {
            if (!(draft.schedules ?? []).some((s) => s.id === scheduleId))
              throw notFound("schedule not found");
            draft.schedules = (draft.schedules ?? []).filter((s) => s.id !== scheduleId);
          });
          return yield* json({ ok: true });
        }),
      );

      yield* add("POST", "/api/pr-plan", (req) =>
        Effect.gen(function* () {
          const body = yield* readBody(req);
          const prUrl = typeof body.prUrl === "string" ? body.prUrl : "";
          const previewUrl = typeof body.previewUrl === "string" ? body.previewUrl : "";
          if (!prUrl || !previewUrl)
            return yield* Effect.fail(badRequest("prUrl and previewUrl are required"));
          const { files, error } = yield* Effect.tryPromise({
            try: () => fetchPrChangedFiles(prUrl),
            catch: () => badRequest("could not read the PR diff"),
          });
          const selection = files.length ? selectTests(suite().tests, files, true) : null;
          return yield* json({
            prUrl,
            previewUrl,
            changedFiles: files,
            diffAvailable: !error,
            ...(error ? { diffError: error } : {}),
            cases: planPrCases(files, previewUrl),
            selectedTests: selection?.selected ?? [],
            note: "Read-only plan. Nothing is posted to the PR.",
          });
        }),
      );

      yield* add("POST", "/api/pr-run", (req) =>
        Effect.gen(function* () {
          const body = yield* readBody(req);
          const prUrl = typeof body.prUrl === "string" ? body.prUrl : "";
          const previewUrl = typeof body.previewUrl === "string" ? body.previewUrl : "";
          if (!prUrl || !previewUrl)
            return yield* Effect.fail(badRequest("prUrl and previewUrl are required"));
          const briefUrl = extractBriefUrl(previewUrl);
          if (briefUrl.kind !== "ok")
            return yield* Effect.fail(
              badRequest(
                briefUrl.kind === "blocked" ? briefUrl.reason : "previewUrl must be an http(s) URL",
              ),
            );
          const { files, error } = yield* Effect.tryPromise({
            try: () => fetchPrChangedFiles(prUrl),
            catch: () => badRequest("could not read the PR diff"),
          });
          const cases = planPrCases(files, previewUrl);
          const db = yield* store.db;
          const provider =
            db.providers.find((p) => p.id === db.activeProviderId) ?? db.providers[0];
          if (!provider) return yield* Effect.fail(notFound("provider not found"));
          const session: StoredSession = {
            id: id(),
            title: `PR test: ${prUrl}`,
            prompt: `Test the pull request ${prUrl} against the preview ${previewUrl}. Changed files: ${files.join(", ") || "(diff unavailable)"}.`,
            platform: "Web",
            mode: "Explore",
            status: "running",
            simulated: false,
            providerName: provider.name,
            model: provider.model || "—",
            workspace: db.settings.workspace,
            createdAt: now(),
            updatedAt: now(),
            durationSec: 0,
            charter: `PR ${prUrl} on preview ${previewUrl}`,
            notes: error ? `Diff unavailable: ${error}` : "",
            script: "",
            steps: [],
            testCases: cases.map((c) => testCase(`[${c.kind}] ${c.title}`)),
            findings: [],
            messages: [
              {
                id: id(),
                role: "user",
                text: `PR test ${prUrl} preview ${previewUrl}`,
                at: now(),
              },
            ],
            summary: "",
            targetUrl: briefUrl.url,
            runMode: "real",
            video: null,
            videoPath: null,
            consoleLogs: [],
            networkLogs: [],
          };
          const created = yield* store.mutate((draft) => {
            draft.sessions.unshift(structuredClone(session));
            return session;
          });
          yield* engine.start(created.id);
          const markdown = [
            `## Fharentic PR test plan`,
            ``,
            `- PR: ${prUrl}`,
            `- Preview: ${previewUrl}`,
            `- Changed files: ${files.length ? files.join(", ") : `unavailable (${error ?? "no diff"})`}`,
            ``,
            ...cases.flatMap((c) => [
              `### [${c.kind}] ${c.title}`,
              ...c.steps.map((s) => `- ${s}`),
              ``,
            ]),
            `Session: ${created.id} (running locally; results land in the session report).`,
          ].join("\n");
          return yield* json(
            { session: publicSession(created), cases, changedFiles: files, markdown },
            201,
          );
        }),
      );

      yield* add("GET", "/api/analytics", () =>
        Effect.gen(function* () {
          const db = yield* store.db;
          const scoped = db.sessions.filter((s) => inWorkspace(s, db.settings));
          return yield* json(
            analytics({
              testRuns: db.testRuns ?? [],
              findings: scoped.flatMap((s) => s.findings),
              sessions: scoped,
            }),
          );
        }),
      );

      // --- Fallbacks ------------------------------------------------------------
      yield* add("*", "/api/*", () => Effect.fail(notFound("not found")));
      yield* add("*", "/*", (req) =>
        ["GET", "HEAD"].includes(req.method.toUpperCase())
          ? serveStatic(new URL(req.url, "http://localhost").pathname)
          : Effect.fail(notFound("not found")),
      );
    }),
  );
