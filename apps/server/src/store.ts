import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Session } from "@fharentic/shared/types";
import { Context, Effect, Layer, Ref } from "effect";
import { SqlClient } from "effect/sql";
import { type StoredDb, type StoredProvider, seed } from "./domain.js";
import { ApiError } from "./errors.js";

/**
 * SQLite store (Effect SQL: @effect/sql-sqlite-node over node:sqlite).
 *
 * The database file lives at apps/server/data/fharentic.db (override with
 * DATABASE_PATH). It is local-only and gitignored; provider API keys are
 * stored in the providers table and never leave this process.
 *
 * Model: one table per v1 entity. Steps, test cases, findings and messages
 * are child rows of a session with an `idx` preserving order. Quarantine is
 * not a table: it is the derived set of findings with status "quarantined"
 * (also exposed as the `quarantine` SQL view for inspection).
 *
 * The whole working set is loaded into memory at start (single-user local
 * tool) and `save()` rewrites the tables inside one transaction, mirroring
 * the old db.json write. On first run an existing legacy data/db.json is
 * imported so seeded/example data carries over; otherwise the seed is used.
 */

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = process.env.FHARENTIC_DATA_DIR ?? join(serverRoot, "data");
export const DB_FILE = process.env.DATABASE_PATH ?? join(DATA_DIR, "fharentic.db");
mkdirSync(dirname(DB_FILE), { recursive: true });
const legacyCandidates = (dbFile: string) => [
  join(dirname(dbFile), "db.json"),
  // Pre-monorepo root data/ — only for the default database location, so
  // tests pointing DATABASE_PATH elsewhere stay isolated.
  ...(dbFile === DB_FILE ? [join(serverRoot, "..", "..", "data", "db.json")] : []),
];

const DDL = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS providers (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, kind TEXT NOT NULL,
     name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL,
     command TEXT NOT NULL, api_key TEXT, installed INTEGER,
     builtin INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL,
     platform TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
     simulated INTEGER NOT NULL, provider_name TEXT NOT NULL,
     model TEXT NOT NULL, seed INTEGER, created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL, duration_sec REAL NOT NULL,
     charter TEXT NOT NULL, notes TEXT NOT NULL, script TEXT NOT NULL,
     summary TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS steps (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL,
     status TEXT NOT NULL, at TEXT)`,
  `CREATE TABLE IF NOT EXISTS test_cases (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
     note TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS findings (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, title TEXT NOT NULL, severity TEXT NOT NULL,
     area TEXT NOT NULL, description TEXT NOT NULL, repro TEXT NOT NULL,
     expected TEXT NOT NULL, actual TEXT NOT NULL, evidence TEXT NOT NULL,
     status TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS messages (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
     at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rules (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, name TEXT NOT NULL,
     grp TEXT NOT NULL, description TEXT NOT NULL, enabled INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS knowledge (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, grp TEXT NOT NULL,
     title TEXT NOT NULL, body TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (
     id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL,
     email TEXT NOT NULL, workspace TEXT NOT NULL, role TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS checklist (
     key TEXT PRIMARY KEY, checked INTEGER NOT NULL)`,
  `CREATE VIEW IF NOT EXISTS quarantine AS
     SELECT f.*, s.title AS session_title FROM findings f
     JOIN sessions s ON s.id = f.session_id WHERE f.status = 'quarantined'`,
];

type Row = Record<string, unknown>;
const str = (v: unknown) => String(v ?? "");
const num = (v: unknown) => Number(v ?? 0);
const bool = (v: unknown) => v === 1 || v === true;
const boolOrNull = (v: unknown) => (v === null || v === undefined ? null : bool(v));

export class Store extends Context.Service<
  Store,
  {
    /** The in-memory working set (same object across calls). */
    readonly db: Effect.Effect<StoredDb>;
    /** Persist the working set to SQLite in one transaction. */
    readonly save: Effect.Effect<void, ApiError>;
    readonly dbFile: string;
  }
>()("fharentic/Store") {}

const loadFromSql = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const providers = yield* sql<Row>`SELECT * FROM providers ORDER BY idx`;
    if (providers.length === 0) return null;
    const sessions = yield* sql<Row>`SELECT * FROM sessions`;
    const steps = yield* sql<Row>`SELECT * FROM steps ORDER BY idx`;
    const testCases = yield* sql<Row>`SELECT * FROM test_cases ORDER BY idx`;
    const findings = yield* sql<Row>`SELECT * FROM findings ORDER BY idx`;
    const messages = yield* sql<Row>`SELECT * FROM messages ORDER BY idx`;
    const rules = yield* sql<Row>`SELECT * FROM rules ORDER BY idx`;
    const knowledge = yield* sql<Row>`SELECT * FROM knowledge ORDER BY idx`;
    const settingsRows = yield* sql<Row>`SELECT * FROM settings WHERE id = 1`;
    const checklistRows = yield* sql<Row>`SELECT * FROM checklist`;
    const meta = yield* sql<Row>`SELECT * FROM meta`;

    const bySession = <T>(rows: readonly Row[], map: (r: Row) => T) => {
      const out = new Map<string, T[]>();
      for (const r of rows) {
        const key = str(r.session_id);
        const list = out.get(key) ?? [];
        list.push(map(r));
        out.set(key, list);
      }
      return out;
    };
    const stepsBy = bySession(steps, (r) => ({
      id: str(r.id),
      label: str(r.label),
      detail: str(r.detail),
      status: str(r.status) as Session["steps"][number]["status"],
      at: r.at === null ? null : str(r.at),
    }));
    const tcBy = bySession(testCases, (r) => ({
      id: str(r.id),
      title: str(r.title),
      status: str(r.status) as Session["testCases"][number]["status"],
      note: str(r.note),
    }));
    const findingsBy = bySession(findings, (r) => ({
      id: str(r.id),
      title: str(r.title),
      severity: str(r.severity) as Session["findings"][number]["severity"],
      area: str(r.area),
      description: str(r.description),
      repro: str(r.repro),
      expected: str(r.expected),
      actual: str(r.actual),
      evidence: str(r.evidence),
      status: str(r.status) as Session["findings"][number]["status"],
    }));
    const messagesBy = bySession(messages, (r) => ({
      id: str(r.id),
      role: str(r.role) as Session["messages"][number]["role"],
      text: str(r.text),
      at: str(r.at),
    }));

    const s = settingsRows[0];
    const db: StoredDb = {
      providers: providers.map(
        (r): StoredProvider => ({
          id: str(r.id),
          kind: str(r.kind) as StoredProvider["kind"],
          name: str(r.name),
          baseUrl: str(r.base_url),
          model: str(r.model),
          command: str(r.command),
          ...(r.api_key ? { apiKey: str(r.api_key) } : {}),
          apiKeySet: Boolean(r.api_key),
          installed: boolOrNull(r.installed),
          builtin: bool(r.builtin),
        }),
      ),
      activeProviderId: str(meta.find((m) => m.key === "active_provider_id")?.value) || "simulated",
      sessions: sessions.map(
        (r): Session => ({
          id: str(r.id),
          title: str(r.title),
          prompt: str(r.prompt),
          platform: str(r.platform) as Session["platform"],
          mode: str(r.mode),
          status: str(r.status) as Session["status"],
          simulated: bool(r.simulated),
          providerName: str(r.provider_name),
          model: str(r.model),
          ...(r.seed === 1 ? { seed: true } : {}),
          createdAt: str(r.created_at),
          updatedAt: str(r.updated_at),
          durationSec: num(r.duration_sec),
          charter: str(r.charter),
          notes: str(r.notes),
          script: str(r.script),
          steps: stepsBy.get(str(r.id)) ?? [],
          testCases: tcBy.get(str(r.id)) ?? [],
          findings: findingsBy.get(str(r.id)) ?? [],
          messages: messagesBy.get(str(r.id)) ?? [],
          summary: str(r.summary),
        }),
      ),
      rules: rules.map((r) => ({
        id: str(r.id),
        name: str(r.name),
        group: str(r.grp),
        description: str(r.description),
        enabled: bool(r.enabled),
      })),
      knowledge: knowledge.map((r) => ({
        id: str(r.id),
        group: str(r.grp) as StoredDb["knowledge"][number]["group"],
        title: str(r.title),
        body: str(r.body),
      })),
      settings: {
        name: str(s?.name),
        email: str(s?.email),
        workspace: str(s?.workspace),
        role: str(s?.role),
      },
      checklist: Object.fromEntries(checklistRows.map((r) => [str(r.key), bool(r.checked)])),
    };
    return db;
  });

const persist = (sql: SqlClient.SqlClient, db: StoredDb) =>
  sql.withTransaction(
    Effect.gen(function* () {
      for (const table of [
        "steps",
        "test_cases",
        "findings",
        "messages",
        "sessions",
        "providers",
        "rules",
        "knowledge",
        "settings",
        "checklist",
      ]) {
        yield* sql.unsafe(`DELETE FROM ${table}`);
      }
      yield* sql`INSERT INTO meta (key, value) VALUES ('schema_version', '1')
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      yield* sql`INSERT INTO meta (key, value)
                 VALUES ('active_provider_id', ${db.activeProviderId})
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      for (const [i, p] of db.providers.entries()) {
        yield* sql`INSERT INTO providers
          (id, idx, kind, name, base_url, model, command, api_key, installed, builtin)
          VALUES (${p.id}, ${i}, ${p.kind}, ${p.name}, ${p.baseUrl}, ${p.model},
                  ${p.command}, ${p.apiKey ?? null},
                  ${p.installed === null ? null : p.installed ? 1 : 0},
                  ${p.builtin ? 1 : 0})`;
      }
      for (const s of db.sessions) {
        yield* sql`INSERT INTO sessions
          (id, title, prompt, platform, mode, status, simulated, provider_name,
           model, seed, created_at, updated_at, duration_sec, charter, notes,
           script, summary)
          VALUES (${s.id}, ${s.title}, ${s.prompt}, ${s.platform}, ${s.mode},
                  ${s.status}, ${s.simulated ? 1 : 0}, ${s.providerName},
                  ${s.model}, ${s.seed ? 1 : null}, ${s.createdAt},
                  ${s.updatedAt}, ${s.durationSec}, ${s.charter}, ${s.notes},
                  ${s.script}, ${s.summary})`;
        for (const [i, st] of s.steps.entries()) {
          yield* sql`INSERT INTO steps (id, session_id, idx, label, detail, status, at)
            VALUES (${st.id}, ${s.id}, ${i}, ${st.label}, ${st.detail}, ${st.status}, ${st.at})`;
        }
        for (const [i, tc] of s.testCases.entries()) {
          yield* sql`INSERT INTO test_cases (id, session_id, idx, title, status, note)
            VALUES (${tc.id}, ${s.id}, ${i}, ${tc.title}, ${tc.status}, ${tc.note})`;
        }
        for (const [i, f] of s.findings.entries()) {
          yield* sql`INSERT INTO findings
            (id, session_id, idx, title, severity, area, description, repro,
             expected, actual, evidence, status)
            VALUES (${f.id}, ${s.id}, ${i}, ${f.title}, ${f.severity}, ${f.area},
                    ${f.description}, ${f.repro}, ${f.expected}, ${f.actual},
                    ${f.evidence}, ${f.status})`;
        }
        for (const [i, m] of s.messages.entries()) {
          yield* sql`INSERT INTO messages (id, session_id, idx, role, text, at)
            VALUES (${m.id}, ${s.id}, ${i}, ${m.role}, ${m.text}, ${m.at})`;
        }
      }
      for (const [i, r] of db.rules.entries()) {
        yield* sql`INSERT INTO rules (id, idx, name, grp, description, enabled)
          VALUES (${r.id}, ${i}, ${r.name}, ${r.group}, ${r.description}, ${r.enabled ? 1 : 0})`;
      }
      for (const [i, k] of db.knowledge.entries()) {
        yield* sql`INSERT INTO knowledge (id, idx, grp, title, body)
          VALUES (${k.id}, ${i}, ${k.group}, ${k.title}, ${k.body})`;
      }
      yield* sql`INSERT INTO settings (id, name, email, workspace, role)
        VALUES (1, ${db.settings.name}, ${db.settings.email},
                ${db.settings.workspace}, ${db.settings.role})`;
      for (const [key, checked] of Object.entries(db.checklist)) {
        yield* sql`INSERT INTO checklist (key, checked)
          VALUES (${key}, ${checked ? 1 : 0})`;
      }
    }),
  );

function readLegacy(dbFile: string): StoredDb | null {
  for (const file of legacyCandidates(dbFile)) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as StoredDb;
      if (Array.isArray(parsed.providers) && Array.isArray(parsed.sessions)) {
        return parsed;
      }
    } catch {
      // Unreadable legacy file: fall through to the seed.
    }
  }
  return null;
}

export const makeStoreLive = (dbFile: string = DB_FILE) =>
  Layer.effect(
    Store,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* Effect.sync(() => mkdirSync(dirname(dbFile), { recursive: true }));
      for (const ddl of DDL) yield* sql.unsafe(ddl);

      let db = yield* loadFromSql(sql);
      let source = "sqlite";
      if (!db) {
        const legacy = readLegacy(dbFile);
        db = legacy ?? seed();
        source = legacy ? "legacy db.json import" : "seed";
        yield* persist(sql, db);
      }
      yield* Effect.log(`Fharentic store: ${dbFile} (${source}, ${db.sessions.length} sessions)`);
      const ref = yield* Ref.make(db);
      return {
        db: Ref.get(ref),
        save: Ref.get(ref).pipe(
          Effect.flatMap((current) => persist(sql, current)),
          Effect.mapError((e) => {
            console.error(e);
            return new ApiError(500, "internal error");
          }),
        ),
        dbFile,
      };
    }),
  );
