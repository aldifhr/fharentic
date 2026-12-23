import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Session, StepTool, TestCaseKind } from "@fharentic/shared/types";
import { Context, Effect, Layer, Ref, Schema, Semaphore } from "effect";
import { SqlClient } from "effect/sql";
import {
  maskedStepValue,
  type StoredDb,
  type StoredProvider,
  type StoredSession,
  seed,
} from "./domain.js";
import { ApiError } from "./errors.js";
import { StoredDbSchema } from "./schemas.js";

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
 * Writes go through `mutate` (M1/M2): the callback edits a deep clone, the
 * diff against the last persisted snapshot is written per entity inside one
 * transaction, and the in-memory working set is swapped only after the
 * persist succeeds. A failed persist therefore leaves memory and DB in
 * agreement (the mutation simply did not happen). A semaphore serializes
 * mutations so handlers and the run engine cannot interleave clone/persist.
 * `db` hands out a clone, never the live object.
 *
 * On first run an existing legacy db.json next to the database file (or, for
 * the default location only, the pre-monorepo root data/db.json) is imported
 * after full Schema validation; an invalid legacy file is logged with its
 * path and the seed is used instead of crashing (M4).
 */

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = process.env.FHARENTIC_DATA_DIR ?? join(serverRoot, "data");
/** No side effects at import time (L5): mkdir happens in the layer. */
export const DB_FILE = process.env.DATABASE_PATH ?? join(DATA_DIR, "fharentic.db");

export const legacyCandidates = (dbFile: string): string[] => [
  join(dirname(dbFile), "db.json"),
  // Pre-monorepo root data/ — only for the untouched default location.
  // Any env override (DATABASE_PATH / FHARENTIC_DATA_DIR) or explicit path
  // parameter stays isolated from the root file (M4).
  ...(!process.env.DATABASE_PATH &&
  !process.env.FHARENTIC_DATA_DIR &&
  dbFile === join(serverRoot, "data", "fharentic.db")
    ? [join(serverRoot, "..", "..", "data", "db.json")]
    : []),
];

const SCHEMA_VERSION = 7;

const DDL = [
  `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS providers (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, kind TEXT NOT NULL,
     name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL,
     command TEXT NOT NULL, api_key TEXT, installed INTEGER,
     builtin INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL DEFAULT 0,
     title TEXT NOT NULL, prompt TEXT NOT NULL,
     platform TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
     simulated INTEGER NOT NULL, provider_name TEXT NOT NULL,
     model TEXT NOT NULL, seed INTEGER, created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL, duration_sec REAL NOT NULL,
     charter TEXT NOT NULL, notes TEXT NOT NULL, script TEXT NOT NULL,
     summary TEXT NOT NULL, target_url TEXT, run_mode TEXT,
     video_path TEXT, video_duration REAL, workspace TEXT)`,
  `CREATE TABLE IF NOT EXISTS steps (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL,
     status TEXT NOT NULL, at TEXT, action TEXT, tool TEXT, target TEXT,
     value TEXT, result TEXT, offset_ms INTEGER, problem INTEGER)`,
  `CREATE TABLE IF NOT EXISTS test_cases (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
     note TEXT NOT NULL, linked_finding_ids TEXT, kind TEXT)`,
  `CREATE TABLE IF NOT EXISTS findings (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, title TEXT NOT NULL, severity TEXT NOT NULL,
     area TEXT NOT NULL, description TEXT NOT NULL, repro TEXT NOT NULL,
     expected TEXT NOT NULL, actual TEXT NOT NULL, evidence TEXT NOT NULL,
     status TEXT NOT NULL, classification TEXT, reproduction TEXT, category TEXT)`,
  `CREATE TABLE IF NOT EXISTS messages (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
     at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS console_logs (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, at TEXT NOT NULL, level TEXT NOT NULL,
     text TEXT NOT NULL, offset_ms INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS network_logs (
     id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
     idx INTEGER NOT NULL, at TEXT NOT NULL, method TEXT NOT NULL,
     url TEXT NOT NULL, status INTEGER, duration_ms INTEGER NOT NULL,
     offset_ms INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS rules (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, name TEXT NOT NULL,
     grp TEXT NOT NULL, description TEXT NOT NULL, enabled INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS knowledge (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, grp TEXT NOT NULL,
     title TEXT NOT NULL, body TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS settings (
     id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL,
     email TEXT NOT NULL, workspace TEXT NOT NULL, role TEXT NOT NULL,
     workspaces_json TEXT)`,
  `CREATE TABLE IF NOT EXISTS checklist (
     key TEXT PRIMARY KEY, checked INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS test_runs (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, started_at TEXT NOT NULL,
     finished_at TEXT NOT NULL, status TEXT NOT NULL, target TEXT,
     results_json TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS schedules (
     id TEXT PRIMARY KEY, idx INTEGER NOT NULL, name TEXT NOT NULL,
     interval_minutes INTEGER NOT NULL, test_ids_json TEXT NOT NULL,
     enabled INTEGER NOT NULL, created_at TEXT NOT NULL,
     last_run_at TEXT, next_run_at TEXT)`,
  `CREATE TABLE IF NOT EXISTS test_quarantine (
     test_id TEXT PRIMARY KEY, quarantined INTEGER NOT NULL,
     updated_at TEXT NOT NULL)`,
  `CREATE VIEW IF NOT EXISTS quarantine AS
     SELECT f.*, s.title AS session_title FROM findings f
     JOIN sessions s ON s.id = f.session_id WHERE f.status = 'quarantined'`,
];

type Row = Record<string, unknown>;
const str = (v: unknown) => String(v ?? "");
const num = (v: unknown) => Number(v ?? 0);
const bool = (v: unknown) => v === 1 || v === true;
const boolOrNull = (v: unknown) => (v === null || v === undefined ? null : bool(v));

export interface StoreShape {
  /** A deep clone of the working set; mutating it affects nothing. */
  readonly db: Effect.Effect<StoredDb>;
  /**
   * Transactional mutation: edit a clone, persist the diff, swap only on
   * success. Throwing ApiError inside `fn` aborts with that error and
   * persists nothing. The returned value is cloned out of the draft.
   */
  readonly mutate: <A>(fn: (draft: StoredDb) => A) => Effect.Effect<A, ApiError>;
  readonly dbFile: string;
}

export class Store extends Context.Service<Store, StoreShape>()("fharentic/Store") {}

// --- Row shapes + diff (M2) --------------------------------------------------

interface ProviderRow {
  id: string;
  idx: number;
  kind: string;
  name: string;
  baseUrl: string;
  model: string;
  command: string;
  apiKey: string | null;
  installed: number | null;
  builtin: number;
}
interface SessionRow {
  id: string;
  idx: number;
  title: string;
  prompt: string;
  platform: string;
  mode: string;
  status: string;
  simulated: number;
  providerName: string;
  model: string;
  seed: number | null;
  createdAt: string;
  updatedAt: string;
  durationSec: number;
  charter: string;
  notes: string;
  script: string;
  summary: string;
  targetUrl: string | null;
  runMode: string | null;
  videoPath: string | null;
  videoDuration: number | null;
  workspace: string | null;
}
interface StepRow {
  id: string;
  sessionId: string;
  idx: number;
  label: string;
  detail: string;
  status: string;
  at: string | null;
  action: string | null;
  tool: string | null;
  target: string | null;
  value: string | null;
  result: string | null;
  offsetMs: number | null;
  problem: number | null;
}
interface ConsoleLogRow {
  id: string;
  sessionId: string;
  idx: number;
  at: string;
  level: string;
  text: string;
  offsetMs: number;
}
interface NetworkLogRow {
  id: string;
  sessionId: string;
  idx: number;
  at: string;
  method: string;
  url: string;
  status: number | null;
  durationMs: number;
  offsetMs: number;
}
interface TestCaseRow {
  id: string;
  sessionId: string;
  idx: number;
  title: string;
  status: string;
  note: string;
  linkedFindingIds: string | null;
  kind: string | null;
}
interface FindingRow {
  id: string;
  sessionId: string;
  idx: number;
  title: string;
  severity: string;
  area: string;
  description: string;
  repro: string;
  expected: string;
  actual: string;
  evidence: string;
  status: string;
  classification: string | null;
  reproduction: string | null;
  category: string | null;
}
interface TestRunRow {
  id: string;
  idx: number;
  startedAt: string;
  finishedAt: string;
  status: string;
  target: string | null;
  resultsJson: string;
}
interface ScheduleRow {
  id: string;
  idx: number;
  name: string;
  intervalMinutes: number;
  testIdsJson: string;
  enabled: number;
  createdAt: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
}
interface MessageRow {
  id: string;
  sessionId: string;
  idx: number;
  role: string;
  text: string;
  at: string;
}
interface RuleRow {
  id: string;
  idx: number;
  name: string;
  group: string;
  description: string;
  enabled: number;
}
interface KnowledgeRow {
  id: string;
  idx: number;
  group: string;
  title: string;
  body: string;
}

const providerRows = (db: StoredDb): ProviderRow[] =>
  db.providers.map((p, idx) => ({
    id: p.id,
    idx,
    kind: p.kind,
    name: p.name,
    baseUrl: p.baseUrl,
    model: p.model,
    command: p.command,
    apiKey: p.apiKey ?? null,
    installed: p.installed === null ? null : p.installed ? 1 : 0,
    builtin: p.builtin ? 1 : 0,
  }));
const sessionRows = (db: StoredDb): SessionRow[] =>
  db.sessions.map((s, idx) => ({
    id: s.id,
    idx,
    title: s.title,
    prompt: s.prompt,
    platform: s.platform,
    mode: s.mode,
    status: s.status,
    simulated: s.simulated ? 1 : 0,
    providerName: s.providerName,
    model: s.model,
    seed: s.seed ? 1 : null,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    durationSec: s.durationSec,
    charter: s.charter,
    notes: s.notes,
    script: s.script,
    summary: s.summary,
    targetUrl: s.targetUrl ?? null,
    runMode: s.runMode ?? null,
    videoPath: s.videoPath ?? null,
    videoDuration: s.video ? s.video.durationSec : null,
    workspace: s.workspace ?? null,
  }));
const childRows = <R extends { id: string }>(
  db: StoredDb,
  pick: (s: StoredSession) => readonly { id: string }[],
  map: (s: StoredSession, item: never, idx: number) => R,
): R[] => db.sessions.flatMap((s) => pick(s).map((item, idx) => map(s, item as never, idx)));

const stepRows = (db: StoredDb): StepRow[] =>
  childRows(
    db,
    (s) => s.steps,
    (s, st: Session["steps"][number], idx) => ({
      id: st.id,
      sessionId: s.id,
      idx,
      label: st.label,
      detail: st.detail,
      status: st.status,
      at: st.at,
      action: st.action ?? st.label,
      tool: st.tool ?? null,
      target: st.target ?? null,
      // Last line of defence: a sensitive typed value is never persisted raw.
      value: maskedStepValue(st) ?? null,
      result: st.result ?? null,
      offsetMs: st.offsetMs ?? null,
      problem: st.problem === undefined ? null : st.problem ? 1 : 0,
    }),
  );
const testCaseRows = (db: StoredDb): TestCaseRow[] =>
  childRows(
    db,
    (s) => s.testCases,
    (s, tc: Session["testCases"][number], idx) => ({
      id: tc.id,
      sessionId: s.id,
      idx,
      title: tc.title,
      status: tc.status,
      note: tc.note,
      linkedFindingIds: tc.linkedFindingIds ? JSON.stringify(tc.linkedFindingIds) : null,
      kind: tc.kind ?? null,
    }),
  );
const findingRows = (db: StoredDb): FindingRow[] =>
  childRows(
    db,
    (s) => s.findings,
    (s, f: Session["findings"][number], idx) => ({
      id: f.id,
      sessionId: s.id,
      idx,
      title: f.title,
      severity: f.severity,
      area: f.area,
      description: f.description,
      repro: f.repro,
      expected: f.expected,
      actual: f.actual,
      evidence: f.evidence,
      status: f.status,
      classification: f.classification ?? null,
      reproduction: f.reproduction ?? null,
      category: f.category ?? null,
    }),
  );
const testRunRows = (db: StoredDb): TestRunRow[] =>
  (db.testRuns ?? []).map((r, idx) => ({
    id: r.id,
    idx,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    status: r.status,
    target: r.target,
    resultsJson: JSON.stringify(r.results),
  }));
const scheduleRows = (db: StoredDb): ScheduleRow[] =>
  (db.schedules ?? []).map((sc, idx) => ({
    id: sc.id,
    idx,
    name: sc.name,
    intervalMinutes: sc.intervalMinutes,
    testIdsJson: JSON.stringify(sc.testIds),
    enabled: sc.enabled ? 1 : 0,
    createdAt: sc.createdAt,
    lastRunAt: sc.lastRunAt,
    nextRunAt: sc.nextRunAt,
  }));
const messageRows = (db: StoredDb): MessageRow[] =>
  childRows(
    db,
    (s) => s.messages,
    (s, m: Session["messages"][number], idx) => ({
      id: m.id,
      sessionId: s.id,
      idx,
      role: m.role,
      text: m.text,
      at: m.at,
    }),
  );
const consoleLogRows = (db: StoredDb): ConsoleLogRow[] =>
  childRows(
    db,
    (s) => s.consoleLogs ?? [],
    (s, log: NonNullable<Session["consoleLogs"]>[number], idx) => ({
      id: log.id,
      sessionId: s.id,
      idx,
      at: log.at,
      level: log.level,
      text: log.text,
      offsetMs: log.offsetMs,
    }),
  );
const networkLogRows = (db: StoredDb): NetworkLogRow[] =>
  childRows(
    db,
    (s) => s.networkLogs ?? [],
    (s, log: NonNullable<Session["networkLogs"]>[number], idx) => ({
      id: log.id,
      sessionId: s.id,
      idx,
      at: log.at,
      method: log.method,
      url: log.url,
      status: log.status,
      durationMs: log.durationMs,
      offsetMs: log.offsetMs,
    }),
  );
const ruleRows = (db: StoredDb): RuleRow[] =>
  db.rules.map((r, idx) => ({
    id: r.id,
    idx,
    name: r.name,
    group: r.group,
    description: r.description,
    enabled: r.enabled ? 1 : 0,
  }));
const knowledgeRows = (db: StoredDb): KnowledgeRow[] =>
  db.knowledge.map((k, idx) => ({ id: k.id, idx, group: k.group, title: k.title, body: k.body }));

interface EntityDiff<R extends { id: string }> {
  upsert: R[];
  delete: string[];
}

const diffRows = <R extends { id: string }>(prev: R[], next: R[]): EntityDiff<R> => {
  const prevById = new Map(prev.map((r) => [r.id, JSON.stringify(r)]));
  const nextIds = new Set(next.map((r) => r.id));
  return {
    upsert: next.filter((r) => prevById.get(r.id) !== JSON.stringify(r)),
    delete: prev.filter((r) => !nextIds.has(r.id)).map((r) => r.id),
  };
};

/**
 * Per-entity diff between the last persisted snapshot and the next one.
 * `prev === null` means first persist: everything is an upsert.
 * Exported for tests proving a small change writes only its own rows.
 */
export const diffDb = (prev: StoredDb | null, next: StoredDb) => ({
  providers: diffRows(prev ? providerRows(prev) : [], providerRows(next)),
  sessions: diffRows(prev ? sessionRows(prev) : [], sessionRows(next)),
  steps: diffRows(prev ? stepRows(prev) : [], stepRows(next)),
  testCases: diffRows(prev ? testCaseRows(prev) : [], testCaseRows(next)),
  findings: diffRows(prev ? findingRows(prev) : [], findingRows(next)),
  messages: diffRows(prev ? messageRows(prev) : [], messageRows(next)),
  consoleLogs: diffRows(prev ? consoleLogRows(prev) : [], consoleLogRows(next)),
  networkLogs: diffRows(prev ? networkLogRows(prev) : [], networkLogRows(next)),
  rules: diffRows(prev ? ruleRows(prev) : [], ruleRows(next)),
  knowledge: diffRows(prev ? knowledgeRows(prev) : [], knowledgeRows(next)),
  testRuns: diffRows(prev ? testRunRows(prev) : [], testRunRows(next)),
  schedules: diffRows(prev ? scheduleRows(prev) : [], scheduleRows(next)),
  quarantinedTestIds: {
    upsert: (next.quarantinedTestIds ?? []).filter(
      (t) => prev === null || !(prev.quarantinedTestIds ?? []).includes(t),
    ),
    delete: prev
      ? (prev.quarantinedTestIds ?? []).filter((t) => !(next.quarantinedTestIds ?? []).includes(t))
      : ([] as string[]),
  },
  settings:
    prev === null || JSON.stringify(prev.settings) !== JSON.stringify(next.settings)
      ? next.settings
      : null,
  checklist: {
    upsert: Object.entries(next.checklist).filter(
      ([key, value]) => prev === null || prev.checklist[key] !== value,
    ),
    delete: prev
      ? Object.keys(prev.checklist).filter((key) => !(key in next.checklist))
      : ([] as string[]),
  },
  activeProviderId:
    prev === null || prev.activeProviderId !== next.activeProviderId ? next.activeProviderId : null,
});

/** All entity ids in the working set (global uniqueness, M3/M4). */
const allIds = (db: StoredDb): string[] => [
  ...db.providers.map((p) => p.id),
  ...db.sessions.flatMap((s) => [
    s.id,
    ...s.steps.map((x) => x.id),
    ...s.testCases.map((x) => x.id),
    ...s.findings.map((x) => x.id),
    ...s.messages.map((x) => x.id),
    ...(s.consoleLogs ?? []).map((x) => x.id),
    ...(s.networkLogs ?? []).map((x) => x.id),
  ]),
  ...db.rules.map((r) => r.id),
  ...db.knowledge.map((k) => k.id),
  ...(db.testRuns ?? []).map((r) => r.id),
  ...(db.schedules ?? []).map((sc) => sc.id),
];

const duplicateId = (db: StoredDb): string | null => {
  const seen = new Set<string>();
  for (const id of allIds(db)) {
    if (seen.has(id)) return id;
    seen.add(id);
  }
  return null;
};

const persistDiff = (sql: SqlClient.SqlClient, prev: StoredDb | null, next: StoredDb) => {
  const diff = diffDb(prev, next);
  return sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`INSERT INTO meta (key, value) VALUES ('schema_version', ${String(SCHEMA_VERSION)})
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      yield* sql`INSERT INTO meta (key, value) VALUES ('initialized', '1')
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      if (diff.activeProviderId !== null) {
        yield* sql`INSERT INTO meta (key, value)
                   VALUES ('active_provider_id', ${diff.activeProviderId})
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      }
      // Deletes first, children before their session (foreign_keys = ON).
      for (const id of diff.steps.delete) yield* sql`DELETE FROM steps WHERE id = ${id}`;
      for (const id of diff.testCases.delete) yield* sql`DELETE FROM test_cases WHERE id = ${id}`;
      for (const id of diff.findings.delete) yield* sql`DELETE FROM findings WHERE id = ${id}`;
      for (const id of diff.messages.delete) yield* sql`DELETE FROM messages WHERE id = ${id}`;
      for (const id of diff.consoleLogs.delete)
        yield* sql`DELETE FROM console_logs WHERE id = ${id}`;
      for (const id of diff.networkLogs.delete)
        yield* sql`DELETE FROM network_logs WHERE id = ${id}`;
      for (const id of diff.sessions.delete) yield* sql`DELETE FROM sessions WHERE id = ${id}`;
      for (const id of diff.providers.delete) yield* sql`DELETE FROM providers WHERE id = ${id}`;
      for (const id of diff.rules.delete) yield* sql`DELETE FROM rules WHERE id = ${id}`;
      for (const id of diff.knowledge.delete) yield* sql`DELETE FROM knowledge WHERE id = ${id}`;
      for (const id of diff.testRuns.delete) yield* sql`DELETE FROM test_runs WHERE id = ${id}`;
      for (const id of diff.schedules.delete) yield* sql`DELETE FROM schedules WHERE id = ${id}`;
      for (const testId of diff.quarantinedTestIds.delete)
        yield* sql`DELETE FROM test_quarantine WHERE test_id = ${testId}`;
      for (const key of diff.checklist.delete) yield* sql`DELETE FROM checklist WHERE key = ${key}`;

      for (const p of diff.providers.upsert) {
        yield* sql`INSERT INTO providers
          (id, idx, kind, name, base_url, model, command, api_key, installed, builtin)
          VALUES (${p.id}, ${p.idx}, ${p.kind}, ${p.name}, ${p.baseUrl}, ${p.model},
                  ${p.command}, ${p.apiKey}, ${p.installed}, ${p.builtin})
          ON CONFLICT(id) DO UPDATE SET idx = excluded.idx, kind = excluded.kind,
            name = excluded.name, base_url = excluded.base_url, model = excluded.model,
            command = excluded.command, api_key = excluded.api_key,
            installed = excluded.installed, builtin = excluded.builtin`;
      }
      for (const s of diff.sessions.upsert) {
        yield* sql`INSERT INTO sessions
          (id, idx, title, prompt, platform, mode, status, simulated, provider_name,
           model, seed, created_at, updated_at, duration_sec, charter, notes,
           script, summary, target_url, run_mode, video_path, video_duration, workspace)
          VALUES (${s.id}, ${s.idx}, ${s.title}, ${s.prompt}, ${s.platform}, ${s.mode},
                  ${s.status}, ${s.simulated}, ${s.providerName}, ${s.model}, ${s.seed},
                  ${s.createdAt}, ${s.updatedAt}, ${s.durationSec}, ${s.charter},
                  ${s.notes}, ${s.script}, ${s.summary}, ${s.targetUrl}, ${s.runMode},
                  ${s.videoPath}, ${s.videoDuration}, ${s.workspace})
          ON CONFLICT(id) DO UPDATE SET idx = excluded.idx, title = excluded.title,
            prompt = excluded.prompt, platform = excluded.platform, mode = excluded.mode,
            status = excluded.status, simulated = excluded.simulated,
            provider_name = excluded.provider_name, model = excluded.model,
            seed = excluded.seed, created_at = excluded.created_at,
            updated_at = excluded.updated_at, duration_sec = excluded.duration_sec,
            charter = excluded.charter, notes = excluded.notes,
            script = excluded.script, summary = excluded.summary,
            target_url = excluded.target_url, run_mode = excluded.run_mode,
            video_path = excluded.video_path, video_duration = excluded.video_duration,
            workspace = excluded.workspace`;
      }
      for (const st of diff.steps.upsert) {
        yield* sql`INSERT INTO steps
          (id, session_id, idx, label, detail, status, at, action, tool, target, value, result,
           offset_ms, problem)
          VALUES (${st.id}, ${st.sessionId}, ${st.idx}, ${st.label}, ${st.detail}, ${st.status},
                  ${st.at}, ${st.action}, ${st.tool}, ${st.target}, ${st.value}, ${st.result},
                  ${st.offsetMs}, ${st.problem})
          ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, idx = excluded.idx,
            label = excluded.label, detail = excluded.detail, status = excluded.status,
            at = excluded.at, action = excluded.action, tool = excluded.tool,
            target = excluded.target, value = excluded.value, result = excluded.result,
            offset_ms = excluded.offset_ms, problem = excluded.problem`;
      }
      for (const tc of diff.testCases.upsert) {
        yield* sql`INSERT INTO test_cases
          (id, session_id, idx, title, status, note, linked_finding_ids, kind)
          VALUES (${tc.id}, ${tc.sessionId}, ${tc.idx}, ${tc.title}, ${tc.status}, ${tc.note},
                  ${tc.linkedFindingIds}, ${tc.kind})
          ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, idx = excluded.idx,
            title = excluded.title, status = excluded.status, note = excluded.note,
            linked_finding_ids = excluded.linked_finding_ids, kind = excluded.kind`;
      }
      for (const f of diff.findings.upsert) {
        yield* sql`INSERT INTO findings
          (id, session_id, idx, title, severity, area, description, repro,
           expected, actual, evidence, status, classification, reproduction, category)
          VALUES (${f.id}, ${f.sessionId}, ${f.idx}, ${f.title}, ${f.severity}, ${f.area},
                  ${f.description}, ${f.repro}, ${f.expected}, ${f.actual},
                  ${f.evidence}, ${f.status}, ${f.classification}, ${f.reproduction},
                  ${f.category})
          ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, idx = excluded.idx,
            title = excluded.title, severity = excluded.severity, area = excluded.area,
            description = excluded.description, repro = excluded.repro,
            expected = excluded.expected, actual = excluded.actual,
            evidence = excluded.evidence, status = excluded.status,
            classification = excluded.classification,
            reproduction = excluded.reproduction, category = excluded.category`;
      }
      for (const m of diff.messages.upsert) {
        yield* sql`INSERT INTO messages (id, session_id, idx, role, text, at)
          VALUES (${m.id}, ${m.sessionId}, ${m.idx}, ${m.role}, ${m.text}, ${m.at})
          ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, idx = excluded.idx,
            role = excluded.role, text = excluded.text, at = excluded.at`;
      }
      for (const log of diff.consoleLogs.upsert) {
        yield* sql`INSERT INTO console_logs (id, session_id, idx, at, level, text, offset_ms)
          VALUES (${log.id}, ${log.sessionId}, ${log.idx}, ${log.at}, ${log.level},
                  ${log.text}, ${log.offsetMs})
          ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, idx = excluded.idx,
            at = excluded.at, level = excluded.level, text = excluded.text,
            offset_ms = excluded.offset_ms`;
      }
      for (const log of diff.networkLogs.upsert) {
        yield* sql`INSERT INTO network_logs
          (id, session_id, idx, at, method, url, status, duration_ms, offset_ms)
          VALUES (${log.id}, ${log.sessionId}, ${log.idx}, ${log.at}, ${log.method},
                  ${log.url}, ${log.status}, ${log.durationMs}, ${log.offsetMs})
          ON CONFLICT(id) DO UPDATE SET session_id = excluded.session_id, idx = excluded.idx,
            at = excluded.at, method = excluded.method, url = excluded.url,
            status = excluded.status, duration_ms = excluded.duration_ms,
            offset_ms = excluded.offset_ms`;
      }
      for (const r of diff.rules.upsert) {
        yield* sql`INSERT INTO rules (id, idx, name, grp, description, enabled)
          VALUES (${r.id}, ${r.idx}, ${r.name}, ${r.group}, ${r.description}, ${r.enabled})
          ON CONFLICT(id) DO UPDATE SET idx = excluded.idx, name = excluded.name,
            grp = excluded.grp, description = excluded.description, enabled = excluded.enabled`;
      }
      for (const k of diff.knowledge.upsert) {
        yield* sql`INSERT INTO knowledge (id, idx, grp, title, body)
          VALUES (${k.id}, ${k.idx}, ${k.group}, ${k.title}, ${k.body})
          ON CONFLICT(id) DO UPDATE SET idx = excluded.idx, grp = excluded.grp,
            title = excluded.title, body = excluded.body`;
      }
      for (const r of diff.testRuns.upsert) {
        yield* sql`INSERT INTO test_runs
          (id, idx, started_at, finished_at, status, target, results_json)
          VALUES (${r.id}, ${r.idx}, ${r.startedAt}, ${r.finishedAt}, ${r.status},
                  ${r.target}, ${r.resultsJson})
          ON CONFLICT(id) DO UPDATE SET idx = excluded.idx,
            started_at = excluded.started_at, finished_at = excluded.finished_at,
            status = excluded.status, target = excluded.target,
            results_json = excluded.results_json`;
      }
      for (const sc of diff.schedules.upsert) {
        yield* sql`INSERT INTO schedules
          (id, idx, name, interval_minutes, test_ids_json, enabled, created_at,
           last_run_at, next_run_at)
          VALUES (${sc.id}, ${sc.idx}, ${sc.name}, ${sc.intervalMinutes},
                  ${sc.testIdsJson}, ${sc.enabled}, ${sc.createdAt}, ${sc.lastRunAt},
                  ${sc.nextRunAt})
          ON CONFLICT(id) DO UPDATE SET idx = excluded.idx, name = excluded.name,
            interval_minutes = excluded.interval_minutes,
            test_ids_json = excluded.test_ids_json, enabled = excluded.enabled,
            created_at = excluded.created_at, last_run_at = excluded.last_run_at,
            next_run_at = excluded.next_run_at`;
      }
      for (const testId of diff.quarantinedTestIds.upsert) {
        yield* sql`INSERT INTO test_quarantine (test_id, quarantined, updated_at)
          VALUES (${testId}, 1, ${new Date().toISOString()})
          ON CONFLICT(test_id) DO UPDATE SET quarantined = 1,
            updated_at = excluded.updated_at`;
      }
      if (diff.settings) {
        yield* sql`INSERT INTO settings (id, name, email, workspace, role, workspaces_json)
          VALUES (1, ${diff.settings.name}, ${diff.settings.email},
                  ${diff.settings.workspace}, ${diff.settings.role},
                  ${JSON.stringify(diff.settings.workspaces ?? [])})
          ON CONFLICT(id) DO UPDATE SET name = excluded.name, email = excluded.email,
            workspace = excluded.workspace, role = excluded.role,
            workspaces_json = excluded.workspaces_json`;
      }
      for (const [key, checked] of diff.checklist.upsert) {
        yield* sql`INSERT INTO checklist (key, checked) VALUES (${key}, ${checked ? 1 : 0})
          ON CONFLICT(key) DO UPDATE SET checked = excluded.checked`;
      }
    }),
  );
};

// --- Load + migrations (L6) --------------------------------------------------

const loadFromSql = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const meta = yield* sql<Row>`SELECT * FROM meta`;
    const initialized = meta.some((m) => m.key === "initialized" && m.value === "1");
    if (!initialized) return null;
    const providers = yield* sql<Row>`SELECT * FROM providers ORDER BY idx`;
    const sessions = yield* sql<Row>`SELECT * FROM sessions ORDER BY idx, created_at DESC`;
    const steps = yield* sql<Row>`SELECT * FROM steps ORDER BY idx`;
    const testCases = yield* sql<Row>`SELECT * FROM test_cases ORDER BY idx`;
    const findings = yield* sql<Row>`SELECT * FROM findings ORDER BY idx`;
    const messages = yield* sql<Row>`SELECT * FROM messages ORDER BY idx`;
    const consoleLogs = yield* sql<Row>`SELECT * FROM console_logs ORDER BY idx`;
    const networkLogs = yield* sql<Row>`SELECT * FROM network_logs ORDER BY idx`;
    const rules = yield* sql<Row>`SELECT * FROM rules ORDER BY idx`;
    const knowledge = yield* sql<Row>`SELECT * FROM knowledge ORDER BY idx`;
    const settingsRows = yield* sql<Row>`SELECT * FROM settings WHERE id = 1`;
    const checklistRows = yield* sql<Row>`SELECT * FROM checklist`;
    const testRunRowsSql = yield* sql<Row>`SELECT * FROM test_runs ORDER BY idx`;
    const scheduleRowsSql = yield* sql<Row>`SELECT * FROM schedules ORDER BY idx`;
    const quarantineRows = yield* sql<Row>`SELECT * FROM test_quarantine WHERE quarantined = 1`;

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
    const STEP_TOOLS: readonly string[] = [
      "navigate",
      "type",
      "click",
      "assert",
      "wait",
      "scroll",
      "screenshot",
      "select",
      "check",
    ];
    const stepsBy = bySession(steps, (r) => {
      const label = str(r.label);
      const base: Session["steps"][number] = {
        id: str(r.id),
        label,
        detail: str(r.detail),
        status: str(r.status) as Session["steps"][number]["status"],
        at: r.at === null || r.at === undefined ? null : str(r.at),
        // Pre-v3 rows have no action column value: backfill from label.
        action: r.action ? str(r.action) : label,
        ...(r.tool && STEP_TOOLS.includes(str(r.tool)) ? { tool: str(r.tool) as StepTool } : {}),
        ...(r.target !== null && r.target !== undefined ? { target: str(r.target) } : {}),
        ...(r.value !== null && r.value !== undefined ? { value: str(r.value) } : {}),
        ...(r.result !== null && r.result !== undefined ? { result: str(r.result) } : {}),
        ...(r.offset_ms !== null && r.offset_ms !== undefined
          ? { offsetMs: num(r.offset_ms) }
          : {}),
        ...(r.problem !== null && r.problem !== undefined ? { problem: bool(r.problem) } : {}),
      };
      const value = maskedStepValue(base);
      return value === undefined ? base : { ...base, value };
    });
    const parseLinkedIds = (v: unknown): string[] | undefined => {
      if (v === null || v === undefined) return undefined;
      try {
        const parsed: unknown = JSON.parse(str(v));
        return Array.isArray(parsed)
          ? parsed.filter((x): x is string => typeof x === "string")
          : undefined;
      } catch {
        return undefined;
      }
    };
    const tcBy = bySession(testCases, (r) => {
      const linkedFindingIds = parseLinkedIds(r.linked_finding_ids);
      return {
        id: str(r.id),
        title: str(r.title),
        status: str(r.status) as Session["testCases"][number]["status"],
        note: str(r.note),
        ...(r.kind ? { kind: str(r.kind) as TestCaseKind } : {}),
        ...(linkedFindingIds ? { linkedFindingIds } : {}),
      };
    });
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
      ...(r.classification
        ? {
            classification: str(r.classification) as NonNullable<
              Session["findings"][number]["classification"]
            >,
          }
        : {}),
      ...(r.reproduction
        ? {
            reproduction: str(r.reproduction) as NonNullable<
              Session["findings"][number]["reproduction"]
            >,
          }
        : {}),
      ...(r.category ? { category: str(r.category) } : {}),
    }));
    const messagesBy = bySession(messages, (r) => ({
      id: str(r.id),
      role: str(r.role) as Session["messages"][number]["role"],
      text: str(r.text),
      at: str(r.at),
    }));

    const consoleBy = bySession(consoleLogs, (r) => ({
      id: str(r.id),
      at: str(r.at),
      level: str(r.level),
      text: str(r.text),
      offsetMs: num(r.offset_ms),
    }));
    const networkBy = bySession(networkLogs, (r) => ({
      id: str(r.id),
      at: str(r.at),
      method: str(r.method),
      url: str(r.url),
      status: r.status === null || r.status === undefined ? null : num(r.status),
      durationMs: num(r.duration_ms),
      offsetMs: num(r.offset_ms),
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
        (r): StoredSession => ({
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
          workspace: str(r.workspace),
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
          ...(r.target_url ? { targetUrl: str(r.target_url) } : {}),
          runMode:
            r.run_mode === "real" || r.run_mode === "simulated"
              ? r.run_mode
              : bool(r.simulated)
                ? "simulated"
                : "real",
          video: r.video_path
            ? {
                url: `/api/sessions/${str(r.id)}/video`,
                durationSec: num(r.video_duration),
              }
            : null,
          videoPath: r.video_path ? str(r.video_path) : null,
          consoleLogs: consoleBy.get(str(r.id)) ?? [],
          networkLogs: networkBy.get(str(r.id)) ?? [],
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
        workspaces: (() => {
          const current = str(s?.workspace);
          try {
            const parsed: unknown = JSON.parse(str(s?.workspaces_json) || "[]");
            if (Array.isArray(parsed)) {
              const names = parsed.filter((x): x is string => typeof x === "string" && !!x);
              if (names.length) return current && !names.includes(current) ? [current, ...names] : names;
            }
          } catch {
            // Fall through to the single-workspace default.
          }
          return current ? [current] : [];
        })(),
      },
      checklist: Object.fromEntries(checklistRows.map((r) => [str(r.key), bool(r.checked)])),
      testRuns: testRunRowsSql.map((r) => ({
        id: str(r.id),
        startedAt: str(r.started_at),
        finishedAt: str(r.finished_at),
        status: str(r.status) as "passed" | "failed" | "blocked",
        target: r.target === null || r.target === undefined ? null : str(r.target),
        results: (() => {
          try {
            const parsed: unknown = JSON.parse(str(r.results_json));
            return Array.isArray(parsed) ? parsed : [];
          } catch {
            return [];
          }
        })(),
      })),
      schedules: scheduleRowsSql.map((r) => ({
        id: str(r.id),
        name: str(r.name),
        intervalMinutes: num(r.interval_minutes),
        testIds: (() => {
          try {
            const parsed: unknown = JSON.parse(str(r.test_ids_json));
            return Array.isArray(parsed)
              ? parsed.filter((x): x is string => typeof x === "string")
              : [];
          } catch {
            return [];
          }
        })(),
        enabled: bool(r.enabled),
        createdAt: str(r.created_at),
        lastRunAt: r.last_run_at ? str(r.last_run_at) : null,
        nextRunAt: r.next_run_at ? str(r.next_run_at) : null,
      })),
      quarantinedTestIds: quarantineRows.map((r) => str(r.test_id)),
    };
    return db;
  });

/**
 * Migration framework: read schema_version, refuse a newer database with a
 * clear error, apply each pending migration in order, then stamp the
 * version. Existing pre-`initialized` databases with data are marked
 * initialized so emptying providers never triggers a re-seed (L6).
 */
const migrate = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* sql.unsafe(`PRAGMA foreign_keys = ON`);
    yield* sql.unsafe(DDL[0] as string); // meta first, to read the version
    const meta = yield* sql<Row>`SELECT * FROM meta`;
    const rawVersion = meta.find((m) => m.key === "schema_version")?.value;
    const version = rawVersion === undefined ? 0 : Number(rawVersion);
    if (!Number.isInteger(version) || version < 0 || version > SCHEMA_VERSION) {
      return yield* Effect.fail(
        new Error(
          `Unsupported Fharentic database schema_version ${JSON.stringify(rawVersion)} ` +
            `(this build supports up to ${SCHEMA_VERSION}); refusing to start so data is not corrupted.`,
        ),
      );
    }
    const ensureTablesAndSessionIdx = Effect.gen(function* () {
      for (const ddl of DDL) yield* sql.unsafe(ddl);
      // Databases created before sessions.idx existed: add + backfill.
      const columns = yield* sql<Row>`PRAGMA table_info(sessions)`;
      if (!columns.some((c) => c.name === "idx")) {
        yield* sql.unsafe(`ALTER TABLE sessions ADD COLUMN idx INTEGER NOT NULL DEFAULT 0`);
        const rows = yield* sql<Row>`SELECT id FROM sessions ORDER BY created_at DESC, rowid ASC`;
        for (const [i, row] of rows.entries()) {
          yield* sql`UPDATE sessions SET idx = ${i} WHERE id = ${str(row.id)}`;
        }
      }
    });
    // v3: explicit agent tooling columns on steps plus the test-case ->
    // finding link column. Databases created before v3 lack them; add
    // each missing column and backfill action from the existing label.
    // Idempotent, so it also repairs a v3 database missing a column.
    const addStepToolingColumns = Effect.gen(function* () {
      yield* ensureTablesAndSessionIdx;
      const stepColumns = yield* sql<Row>`PRAGMA table_info(steps)`;
      const present = new Set(stepColumns.map((c) => str(c.name)));
      for (const column of ["action", "tool", "target", "value", "result"]) {
        if (!present.has(column)) {
          yield* sql.unsafe(`ALTER TABLE steps ADD COLUMN ${column} TEXT`);
        }
      }
      yield* sql`UPDATE steps SET action = label WHERE action IS NULL`;
      const tcColumns = yield* sql<Row>`PRAGMA table_info(test_cases)`;
      if (!tcColumns.some((c) => c.name === "linked_finding_ids")) {
        yield* sql.unsafe(`ALTER TABLE test_cases ADD COLUMN linked_finding_ids TEXT`);
      }
    });
    // v4: real-run columns (sessions.target_url/run_mode/video_*,
    // steps.offset_ms/problem) plus console_logs/network_logs tables
    // (created by the DDL above). Idempotent like v3.
    const addRealRunColumns = Effect.gen(function* () {
      yield* addStepToolingColumns;
      const sessionColumns = yield* sql<Row>`PRAGMA table_info(sessions)`;
      const present = new Set(sessionColumns.map((c) => str(c.name)));
      for (const column of ["target_url", "run_mode", "video_path"]) {
        if (!present.has(column)) {
          yield* sql.unsafe(`ALTER TABLE sessions ADD COLUMN ${column} TEXT`);
        }
      }
      if (!present.has("video_duration")) {
        yield* sql.unsafe(`ALTER TABLE sessions ADD COLUMN video_duration REAL`);
      }
      const stepColumns = yield* sql<Row>`PRAGMA table_info(steps)`;
      const stepPresent = new Set(stepColumns.map((c) => str(c.name)));
      if (!stepPresent.has("offset_ms")) {
        yield* sql.unsafe(`ALTER TABLE steps ADD COLUMN offset_ms INTEGER`);
      }
      if (!stepPresent.has("problem")) {
        yield* sql.unsafe(`ALTER TABLE steps ADD COLUMN problem INTEGER`);
      }
    });
    // v5: finding classification/reproduction/category columns plus
    // test_runs/schedules/test_quarantine tables (DDL above). Idempotent.
    const addCloneColumns = Effect.gen(function* () {
      yield* addRealRunColumns;
      const findingColumns = yield* sql<Row>`PRAGMA table_info(findings)`;
      const present = new Set(findingColumns.map((c) => str(c.name)));
      for (const column of ["classification", "reproduction", "category"]) {
        if (!present.has(column)) {
          yield* sql.unsafe(`ALTER TABLE findings ADD COLUMN ${column} TEXT`);
        }
      }
    });
    // v6: multi-workspace. Sessions gain a workspace column and settings the
    // full workspace list; existing sessions are stamped with the current
    // workspace so nothing disappears from the UI after upgrading.
    const addWorkspaceColumns = Effect.gen(function* () {
      yield* addCloneColumns;
      const sessionColumns = yield* sql<Row>`PRAGMA table_info(sessions)`;
      if (!sessionColumns.some((c) => str(c.name) === "workspace")) {
        yield* sql.unsafe(`ALTER TABLE sessions ADD COLUMN workspace TEXT`);
      }
      const settingsColumns = yield* sql<Row>`PRAGMA table_info(settings)`;
      if (!settingsColumns.some((c) => str(c.name) === "workspaces_json")) {
        yield* sql.unsafe(`ALTER TABLE settings ADD COLUMN workspaces_json TEXT`);
      }
      const settingsRow = (yield* sql<Row>`SELECT workspace, workspaces_json FROM settings WHERE id = 1`)[0];
      const workspace = str(settingsRow?.workspace) || "my-workspace";
      yield* sql`UPDATE sessions SET workspace = ${workspace}
                 WHERE workspace IS NULL OR workspace = ''`;
      if (!str(settingsRow?.workspaces_json)) {
        yield* sql`UPDATE settings SET workspaces_json = ${JSON.stringify([workspace])}
                   WHERE id = 1`;
      }
    });
    // v7: explicit test-case kind, so status logic never depends on the title.
    const addTestCaseKind = Effect.gen(function* () {
      yield* addWorkspaceColumns;
      const testCaseColumns = yield* sql<Row>`PRAGMA table_info(test_cases)`;
      if (!testCaseColumns.some((c) => str(c.name) === "kind")) {
        yield* sql.unsafe(`ALTER TABLE test_cases ADD COLUMN kind TEXT`);
      }
    });
    const migrations: { version: number; apply: Effect.Effect<void, unknown> }[] = [
      { version: 1, apply: ensureTablesAndSessionIdx },
      // v1 databases predate sessions.idx and the initialized flag; the
      // DDL is IF NOT EXISTS so re-running it only fills the gaps.
      { version: 2, apply: ensureTablesAndSessionIdx },
      { version: 3, apply: addStepToolingColumns },
      { version: 4, apply: addRealRunColumns },
      { version: 5, apply: addCloneColumns },
      { version: 6, apply: addWorkspaceColumns },
      { version: 7, apply: addTestCaseKind },
    ];
    for (const migration of migrations) {
      if (migration.version > version) yield* migration.apply;
    }
    // Already-current databases: the column ensure is idempotent and cheap.
    if (version === SCHEMA_VERSION) yield* addTestCaseKind;
    yield* sql`INSERT INTO meta (key, value) VALUES ('schema_version', ${String(SCHEMA_VERSION)})
               ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
    const initialized = meta.some((m) => m.key === "initialized" && m.value === "1");
    if (!initialized) {
      const counts = yield* sql<Row>`
        SELECT (SELECT COUNT(*) FROM providers) AS providers,
               (SELECT COUNT(*) FROM settings) AS settings,
               (SELECT COUNT(*) FROM sessions) AS sessions`;
      const hasData = counts.some(
        (r) => num(r.providers) > 0 || num(r.settings) > 0 || num(r.sessions) > 0,
      );
      if (hasData) {
        yield* sql`INSERT INTO meta (key, value) VALUES ('initialized', '1')
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
      }
    }
  });

// --- Legacy import (M4) ------------------------------------------------------

class LegacyError extends Error {}

const MAX_LEGACY_BYTES = 10_000_000;

function readLegacy(dbFile: string): { db: StoredDb; file: string } | null {
  for (const file of legacyCandidates(dbFile)) {
    if (!existsSync(file)) continue;
    try {
      if (statSync(file).size > MAX_LEGACY_BYTES)
        throw new LegacyError(`file is larger than ${MAX_LEGACY_BYTES} bytes`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        throw new LegacyError("invalid JSON");
      }
      let decoded: typeof StoredDbSchema.Type;
      try {
        decoded = Schema.decodeUnknownSync(StoredDbSchema, { onExcessProperty: "error" })(parsed);
      } catch {
        // Do not log the decode error itself: it can echo field values.
        throw new LegacyError("schema validation failed");
      }
      const db = decoded as StoredDb;
      if (db.providers.length === 0) throw new LegacyError("no providers");
      if (!db.providers.some((p) => p.id === db.activeProviderId))
        throw new LegacyError("activeProviderId does not match any provider");
      const dup = duplicateId(db);
      if (dup) throw new LegacyError(`duplicate id ${JSON.stringify(dup)}`);
      for (const p of db.providers) p.apiKeySet = Boolean(p.apiKey);
      // Legacy steps predate the tooling fields: backfill action from
      // label and mask any sensitive typed value before it persists.
      db.testRuns ??= [];
      db.schedules ??= [];
      db.quarantinedTestIds ??= [];
      db.settings.workspaces ??= db.settings.workspace ? [db.settings.workspace] : ["my-workspace"];
      for (const session of db.sessions) {
        session.workspace ||= db.settings.workspace || "my-workspace";
        session.runMode ??= session.simulated ? "simulated" : "real";
        session.video ??= null;
        session.consoleLogs ??= [];
        session.networkLogs ??= [];
        for (const s of session.steps) {
          s.action ??= s.label;
          const value = maskedStepValue(s);
          if (value !== undefined) s.value = value;
        }
      }
      return { db, file };
    } catch (e) {
      const reason = e instanceof LegacyError ? e.message : "unreadable";
      console.error(
        `Fharentic: ignoring invalid legacy file ${file} (${reason}); starting from seed data instead.`,
      );
      return null;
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
      yield* migrate(sql);

      let db = yield* loadFromSql(sql);
      let source = "sqlite";
      if (!db) {
        const legacy = readLegacy(dbFile);
        db = legacy?.db ?? seed();
        source = legacy ? `legacy import from ${legacy.file}` : "seed";
        yield* persistDiff(sql, null, db);
      }
      yield* Effect.log(`Fharentic store: ${dbFile} (${source}, ${db.sessions.length} sessions)`);
      const ref = yield* Ref.make(db);
      const persistedRef = yield* Ref.make(structuredClone(db));
      const semaphore = yield* Semaphore.make(1);
      return {
        db: Ref.get(ref).pipe(Effect.map((current) => structuredClone(current))),
        mutate: <A>(fn: (draft: StoredDb) => A) =>
          semaphore.withPermit(
            Effect.gen(function* () {
              const current = yield* Ref.get(ref);
              const draft = structuredClone(current);
              let result: A;
              try {
                result = fn(draft);
              } catch (e) {
                if (e instanceof ApiError) return yield* Effect.fail(e);
                throw e;
              }
              // Sensitive typed values are masked before they can persist
              // or be served, whatever the mutation set.
              for (const session of draft.sessions) {
                for (const s of session.steps) {
                  const value = maskedStepValue(s);
                  if (value !== undefined) s.value = value;
                  s.action ??= s.label;
                }
              }
              if (duplicateId(draft)) {
                console.error("Fharentic store: mutation rejected (duplicate entity id)");
                return yield* Effect.fail(new ApiError(500, "internal error"));
              }
              const persisted = yield* Ref.get(persistedRef);
              yield* persistDiff(sql, persisted, draft).pipe(
                Effect.mapError(() => {
                  // Generic tag only: SQL errors can carry bound parameters
                  // (including provider API keys) — never log them (L3).
                  console.error("Fharentic store: persist failed; mutation rolled back");
                  return new ApiError(500, "internal error");
                }),
              );
              yield* Ref.set(ref, draft);
              yield* Ref.set(persistedRef, structuredClone(draft));
              return structuredClone(result);
            }),
          ),
        dbFile,
      };
    }),
  );
