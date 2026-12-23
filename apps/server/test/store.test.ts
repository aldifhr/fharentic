import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { afterAll, describe, expect, it, vi } from "vitest";
import { finding, seed } from "../src/domain.js";
import { ApiError } from "../src/errors.js";
import { diffDb, legacyCandidates, makeStoreLive, Store } from "../src/store.js";

const dir = mkdtempSync(join(tmpdir(), "fharentic-store-"));
const dbFile = join(dir, "test.db");

const layerFor = (file: string) =>
  makeStoreLive(file).pipe(Layer.provideMerge(SqliteClient.layer({ filename: file })));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("SQLite store", () => {
  it("seeds on first run and creates the v1 tables", async () => {
    const runtime = ManagedRuntime.make(layerFor(dbFile));
    try {
      const { sessions, providers, tables } = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const sql = yield* SqlClient.SqlClient;
          const db = yield* store.db;
          const rows = yield* sql<{ name: string }>`
            SELECT name FROM sqlite_master
            WHERE type IN ('table', 'view') ORDER BY name`;
          return {
            sessions: db.sessions.length,
            providers: db.providers.map((p) => p.id),
            tables: rows.map((r) => r.name),
          };
        }),
      );
      expect(sessions).toBe(3);
      expect(providers).toEqual(["simulated", "opencode", "codex", "claude"]);
      for (const table of [
        "sessions",
        "steps",
        "test_cases",
        "findings",
        "messages",
        "providers",
        "rules",
        "knowledge",
        "settings",
        "checklist",
        "meta",
        "quarantine",
      ]) {
        expect(tables).toContain(table);
      }
    } finally {
      await runtime.dispose();
    }
  });

  it("persists session/finding/checklist/settings changes across restart", async () => {
    const first = ManagedRuntime.make(layerFor(dbFile));
    try {
      await first.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          yield* store.mutate((db) => {
            db.sessions[0]?.findings.unshift(
              finding("Persisted bug", "high", "Checkout", "survives restart"),
            );
            db.checklist = { workspace: true, rules: false };
            db.settings = { ...db.settings, workspace: "persisted-ws" };
          });
        }),
      );
    } finally {
      await first.dispose();
    }

    const second = ManagedRuntime.make(layerFor(dbFile));
    try {
      const db = await second.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          return yield* store.db;
        }),
      );
      expect(db.sessions[0].findings.some((f) => f.title === "Persisted bug")).toBe(true);
      expect(db.checklist).toEqual({ workspace: true, rules: false });
      expect(db.settings.workspace).toBe("persisted-ws");
      // Child rows keep their order and shape.
      expect(db.sessions[0].steps.length).toBeGreaterThanOrEqual(6);
      expect(db.sessions[0].testCases).toHaveLength(4);
      expect(db.sessions[0].seed).toBe(true);
    } finally {
      await second.dispose();
    }
  });

  it("imports a legacy db.json next to the database file once", async () => {
    const legacyDir = mkdtempSync(join(tmpdir(), "fharentic-legacy-"));
    const legacyDb = join(legacyDir, "fharentic.db");
    writeFileSync(
      join(legacyDir, "db.json"),
      JSON.stringify({
        providers: [
          {
            id: "simulated",
            kind: "simulated",
            name: "Simulated (built-in)",
            baseUrl: "",
            model: "simulated-v1",
            command: "",
            apiKeySet: false,
            installed: true,
            builtin: true,
          },
        ],
        activeProviderId: "simulated",
        sessions: [],
        rules: [],
        knowledge: [],
        settings: { name: "Legacy", email: "", workspace: "legacy", role: "" },
        checklist: { session: true },
      }),
    );
    const runtime = ManagedRuntime.make(layerFor(legacyDb));
    try {
      const db = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          return yield* store.db;
        }),
      );
      expect(db.settings.name).toBe("Legacy");
      expect(db.checklist).toEqual({ session: true });
      expect(db.sessions).toHaveLength(0);
    } finally {
      await runtime.dispose();
      rmSync(legacyDir, { recursive: true, force: true });
    }
  });
});

describe("Store.mutate transactions (M1/M2)", () => {
  it("db hands out a clone; mutating it leaks nothing", async () => {
    const file = join(dir, "clone.db");
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      const result = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const db = yield* store.db;
          const first = db.providers[0];
          if (first) first.installed = false;
          db.sessions.length = 0;
          const again = yield* store.db;
          return { installed: again.providers[0]?.installed, sessions: again.sessions.length };
        }),
      );
      expect(result).toEqual({ installed: true, sessions: 3 });
    } finally {
      await runtime.dispose();
    }
  });

  it("ApiError inside mutate rolls back; persist failure rolls back too", async () => {
    const file = join(dir, "rollback.db");
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      const outcome = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const sql = yield* SqlClient.SqlClient;
          const aborted = yield* Effect.flip(
            store.mutate((draft) => {
              draft.settings.workspace = "should-not-stick";
              throw new ApiError(400, "nope");
            }),
          );
          const afterAbort = (yield* store.db).settings.workspace;
          // Sabotage persistence: the checklist table disappears.
          yield* sql.unsafe(`DROP TABLE checklist`);
          const persistError = yield* Effect.flip(
            store.mutate((draft) => {
              draft.checklist = { workspace: true };
            }),
          );
          const afterFailure = yield* store.db;
          return { aborted, afterAbort, persistError, checklist: afterFailure.checklist };
        }),
      );
      expect(outcome.aborted.status).toBe(400);
      expect(outcome.afterAbort).not.toBe("should-not-stick");
      expect(outcome.persistError.status).toBe(500);
      expect(outcome.checklist).toEqual({});
    } finally {
      await runtime.dispose();
    }
  });

  it("concurrent mutations are serialized, none are lost", async () => {
    const file = join(dir, "concurrent.db");
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      const count = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          yield* Effect.all(
            Array.from({ length: 20 }, (_, i) =>
              store.mutate((draft) => {
                draft.rules.push({
                  id: `rule-${i}`,
                  name: `Rule ${i}`,
                  group: "Test",
                  description: "",
                  enabled: true,
                });
              }),
            ),
            { concurrency: "unbounded" },
          );
          return (yield* store.db).rules.filter((r) => r.id.startsWith("rule-")).length;
        }),
      );
      expect(count).toBe(20);
    } finally {
      await runtime.dispose();
    }
  });

  it("diffDb writes only changed entities; untouched rows keep their rowid", async () => {
    const prev = seed();
    const next = structuredClone(prev);
    next.checklist = { workspace: true };
    const diff = diffDb(prev, next);
    expect(diff.checklist.upsert).toEqual([["workspace", true]]);
    expect(diff.providers.upsert).toHaveLength(0);
    expect(diff.sessions.upsert).toHaveLength(0);
    expect(diff.steps.upsert).toHaveLength(0);
    expect(diff.settings).toBeNull();

    const stepChanged = structuredClone(prev);
    const firstStep = stepChanged.sessions[0]?.steps[0];
    if (firstStep) firstStep.status = "failed";
    const stepDiff = diffDb(prev, stepChanged);
    expect(stepDiff.steps.upsert).toHaveLength(1);
    expect(stepDiff.sessions.upsert).toHaveLength(0);

    const file = join(dir, "rowid.db");
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      const rowids = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const sql = yield* SqlClient.SqlClient;
          const before = yield* sql<{ rowid: number; id: string }>`
            SELECT rowid, id FROM providers ORDER BY idx`;
          yield* store.mutate((draft) => {
            draft.checklist = { rules: true };
          });
          const after = yield* sql<{ rowid: number; id: string }>`
            SELECT rowid, id FROM providers ORDER BY idx`;
          return { before: before.map((r) => r.rowid), after: after.map((r) => r.rowid) };
        }),
      );
      expect(rowids.after).toEqual(rowids.before);
    } finally {
      await runtime.dispose();
    }
  });
});

describe("legacy import hardening (M4)", () => {
  const validLegacy = () => ({
    providers: [
      {
        id: "simulated",
        kind: "simulated",
        name: "Simulated (built-in)",
        baseUrl: "",
        model: "simulated-v1",
        command: "",
        apiKeySet: false,
        installed: true,
        builtin: true,
      },
      // biome-ignore lint/suspicious/noExplicitAny: legacy JSON fixture shape
    ] as any[],
    activeProviderId: "simulated",
    sessions: [],
    rules: [],
    knowledge: [],
    settings: { name: "Legacy", email: "", workspace: "legacy", role: "" },
    checklist: { session: true },
  });

  const runWithLegacy = async (content: string) => {
    const legacyDir = mkdtempSync(join(tmpdir(), "fharentic-legacy-bad-"));
    const legacyFile = join(legacyDir, "db.json");
    writeFileSync(legacyFile, content);
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const runtime = ManagedRuntime.make(layerFor(join(legacyDir, "fharentic.db")));
    try {
      const db = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          return yield* store.db;
        }),
      );
      return { db, legacyFile, errors: spy.mock.calls.map((c) => String(c[0])) };
    } finally {
      await runtime.dispose();
      spy.mockRestore();
      rmSync(legacyDir, { recursive: true, force: true });
    }
  };

  it("invalid JSON / schema / duplicate ids / unknown checklist key fall back to seed, logged with path", async () => {
    const cases: [string, string][] = [
      ["{not json", "invalid JSON"],
      [JSON.stringify({ providers: [], sessions: [] }), "schema validation failed"],
      [
        JSON.stringify({
          ...validLegacy(),
          providers: [validLegacy().providers[0], validLegacy().providers[0]],
        }),
        "duplicate id",
      ],
      [
        JSON.stringify({ ...validLegacy(), checklist: { bogus: true } }),
        "schema validation failed",
      ],
      [JSON.stringify({ ...validLegacy(), activeProviderId: "missing" }), "activeProviderId"],
    ];
    for (const [content, reason] of cases) {
      const { db, legacyFile, errors } = await runWithLegacy(content);
      expect(db.sessions, reason).toHaveLength(3); // seed, server still up
      expect(db.settings.email).toBe("you@example.com");
      expect(errors.some((e) => e.includes(legacyFile) && e.includes(reason))).toBe(true);
    }
  });

  it("preserves a legacy provider apiKey and recomputes apiKeySet", async () => {
    const legacy = validLegacy();
    legacy.providers.push({
      id: "custom-1",
      kind: "custom",
      name: "Custom",
      baseUrl: "https://api.example.com/v1",
      model: "m",
      command: "",
      apiKey: "legacy-secret",
      apiKeySet: false,
      installed: null,
      builtin: false,
    });
    const { db } = await runWithLegacy(JSON.stringify(legacy));
    const custom = db.providers.find((p) => p.id === "custom-1");
    expect(custom?.apiKey).toBe("legacy-secret");
    expect(custom?.apiKeySet).toBe(true);
  });

  it("DATABASE_PATH override never imports the root db.json", () => {
    const testDir = dirname(fileURLToPath(import.meta.url));
    const defaultDb = join(testDir, "..", "data", "fharentic.db");
    const rootLegacy = join(testDir, "..", "..", "..", "data", "db.json");
    expect(legacyCandidates(defaultDb)).toContain(rootLegacy);
    vi.stubEnv("DATABASE_PATH", join(dir, "elsewhere.db"));
    try {
      expect(legacyCandidates(join(dir, "elsewhere.db"))).not.toContain(rootLegacy);
      expect(legacyCandidates(defaultDb)).not.toContain(rootLegacy);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(legacyCandidates(join(dir, "elsewhere.db"))).not.toContain(rootLegacy);
  });
});

describe("schema version, migrations, FK, initialized flag (L6)", () => {
  it("refuses a database from a newer schema_version with a clear error", async () => {
    const file = join(dir, "future.db");
    const raw = new DatabaseSync(file);
    raw.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    raw.prepare(`INSERT INTO meta (key, value) VALUES ('schema_version', '99')`).run();
    raw.close();
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      await expect(
        runtime.runPromise(
          Effect.gen(function* () {
            const store = yield* Store;
            return yield* store.db;
          }),
        ),
      ).rejects.toThrow(/schema_version/);
    } finally {
      await runtime.dispose();
    }
  });

  it("empty providers in an initialized DB do not trigger a re-seed", async () => {
    const file = join(dir, "empty-providers.db");
    const first = ManagedRuntime.make(layerFor(file));
    try {
      await first.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          yield* store.mutate((draft) => {
            draft.providers = [];
            draft.activeProviderId = "";
            draft.settings.workspace = "kept-ws";
          });
        }),
      );
    } finally {
      await first.dispose();
    }
    const second = ManagedRuntime.make(layerFor(file));
    try {
      const db = await second.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          return yield* store.db;
        }),
      );
      expect(db.providers).toHaveLength(0);
      expect(db.sessions).toHaveLength(3);
      expect(db.settings.workspace).toBe("kept-ws");
    } finally {
      await second.dispose();
    }
  });

  it("foreign keys are enforced", async () => {
    const file = join(dir, "fk.db");
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      const failed = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          yield* store.db;
          const sql = yield* SqlClient.SqlClient;
          const result = yield* Effect.flip(
            sql`INSERT INTO steps (id, session_id, idx, label, detail, status, at)
                VALUES ('orphan', 'no-such-session', 0, 'x', 'y', 'pending', NULL)`,
          );
          return result;
        }),
      );
      expect(failed).toBeTruthy();
    } finally {
      await runtime.dispose();
    }
  });

  it("migrates a pre-idx sessions table and preserves order", async () => {
    const file = join(dir, "old-sessions.db");
    const raw = new DatabaseSync(file);
    raw.exec(`
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO meta VALUES ('schema_version', '1'), ('initialized', '1'),
        ('active_provider_id', 'simulated');
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL,
        platform TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
        simulated INTEGER NOT NULL, provider_name TEXT NOT NULL,
        model TEXT NOT NULL, seed INTEGER, created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL, duration_sec REAL NOT NULL,
        charter TEXT NOT NULL, notes TEXT NOT NULL, script TEXT NOT NULL,
        summary TEXT NOT NULL);
    `);
    const insert = raw.prepare(
      `INSERT INTO sessions VALUES (?, ?, 'p', 'Web', 'Explore', 'completed', 1,
        'Simulated (built-in)', 'simulated-v1', NULL, ?, ?, 1, 'c', '', '', 's')`,
    );
    insert.run("older", "Older", "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
    insert.run("newer", "Newer", "2026-01-02T00:00:00.000Z", "2026-01-02T00:00:00.000Z");
    raw.close();
    const runtime = ManagedRuntime.make(layerFor(file));
    try {
      const titles = await runtime.runPromise(
        Effect.gen(function* () {
          const store = yield* Store;
          const db = yield* store.db;
          const sql = yield* SqlClient.SqlClient;
          const columns = yield* sql<{ name: string }>`PRAGMA table_info(sessions)`;
          expect(columns.map((c) => c.name)).toContain("idx");
          return db.sessions.map((s) => s.title);
        }),
      );
      expect(titles).toEqual(["Newer", "Older"]);
    } finally {
      await runtime.dispose();
    }
  });
});
