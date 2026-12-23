import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, ManagedRuntime } from "effect";
import { SqlClient } from "effect/sql";
import { afterAll, describe, expect, it } from "vitest";
import { finding } from "../src/domain.js";
import { makeStoreLive, Store } from "../src/store.js";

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
          const db = yield* store.db;
          db.sessions[0].findings.unshift(
            finding("Persisted bug", "high", "Checkout", "survives restart"),
          );
          db.checklist = { workspace: true, rules: false };
          db.settings = { ...db.settings, workspace: "persisted-ws" };
          yield* store.save;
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
      expect(db.sessions[0].steps).toHaveLength(5);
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
