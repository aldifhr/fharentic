import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  Schedule,
  TestRunRecord,
  YamlTestResult,
  YamlTestSummary,
} from "@fharentic/shared/types";
import { Effect, Layer } from "effect";
import { id, now } from "./domain.js";
import { Store, type StoreShape } from "./store.js";
import { runYamlTests } from "./yaml-runner.js";
import {
  discoverTests,
  loadConfig,
  projectDirFromEnv,
  resolveEnv,
  type YamlTestFile,
} from "./yaml-test.js";

/**
 * YAML suite service: discovery, bounded-parallel runs persisted to run
 * history, quarantine, and the local scheduler (interval schedules that run
 * while the server is alive — there is no hosted cron).
 */

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
export const defaultProjectDir = (): string => projectDirFromEnv(serverRoot);

export interface SuiteContext {
  projectDir: string;
  dataDir: string;
  tests: YamlTestFile[];
  modules: YamlTestFile[];
  errors: { path: string; error: string }[];
}

export const loadSuite = (projectDir: string, dataDir: string): SuiteContext => {
  const config = loadConfig(projectDir);
  const { tests, modules, errors } = discoverTests(projectDir, config);
  return { projectDir, dataDir, tests, modules, errors };
};

export const summarizeTests = (
  suite: SuiteContext,
  quarantinedIds: readonly string[],
): YamlTestSummary[] => [
  ...suite.tests.map((t) => ({
    id: t.id,
    path: t.path,
    description: t.description,
    labels: t.labels,
    url: t.url ?? null,
    quarantined: quarantinedIds.includes(t.id),
  })),
  ...suite.errors.map((e) => ({
    id: e.path,
    path: e.path,
    description: "",
    labels: [],
    url: null,
    quarantined: false,
    error: e.error,
  })),
];

export interface RunSuiteInput {
  ids?: string[];
  target?: string;
  environment?: string;
  parallelism?: number;
}

/** Run selected (or all) YAML tests and persist the run record. */
export async function runSuite(
  store: StoreShape,
  suite: SuiteContext,
  input: RunSuiteInput,
): Promise<TestRunRecord> {
  const config = loadConfig(suite.projectDir);
  const target = input.target ? config?.targets[input.target] : undefined;
  if (input.target && config && !target) {
    throw new Error(`target "${input.target}" is not defined in fharentic.config.yaml`);
  }
  let selected = suite.tests;
  if (input.ids?.length) {
    const missing = input.ids.filter((testId) => !suite.tests.some((t) => t.id === testId));
    if (missing.length) throw new Error(`unknown test id(s): ${missing.join(", ")}`);
    selected = suite.tests.filter((t) => input.ids?.includes(t.id));
  } else if (target?.labels?.length) {
    selected = suite.tests.filter((t) => target.labels?.some((l) => t.labels.includes(l)));
  }
  const db = await Effect.runPromise(store.db);
  const quarantined = new Set(db.quarantinedTestIds ?? []);
  const startedAt = now();
  // Env is resolved per test (test-file env differs); baseUrl from environment.
  const results: YamlTestResult[] = [];
  const parallelism = Math.max(1, Math.min(input.parallelism ?? 2, 8));
  const queue = [...selected];
  const workers = Array.from({ length: Math.min(parallelism, queue.length || 1) }, async () => {
    for (;;) {
      const test = queue.shift();
      if (!test) return;
      const { env, baseUrl } = resolveEnv({
        config,
        environment: input.environment ?? target?.environment,
        testEnv: test.env,
      });
      const [result] = await runYamlTests([test], {
        projectDir: suite.projectDir,
        dataDir: suite.dataDir,
        modules: suite.modules,
        env,
        baseUrl,
        ...(target?.viewport ? { viewport: target.viewport } : {}),
        ...(target?.userAgent ? { userAgent: target.userAgent } : {}),
        ...(target?.locale ? { locale: target.locale } : {}),
        ...(config?.browser.headless !== undefined ? { headless: config.browser.headless } : {}),
        parallelism: 1,
        quarantinedIds: quarantined,
      });
      if (result) results.push(result);
    }
  });
  await Promise.all(workers);
  results.sort(
    (a, b) =>
      selected.findIndex((t) => t.id === a.testId) - selected.findIndex((t) => t.id === b.testId),
  );
  const record: TestRunRecord = {
    id: id(),
    startedAt,
    finishedAt: now(),
    status: results.some((r) => r.status === "failed")
      ? "failed"
      : results.length && results.every((r) => r.status === "blocked" || r.status === "skipped")
        ? "blocked"
        : "passed",
    target: input.target ?? input.environment ?? null,
    results,
  };
  await Effect.runPromise(
    store.mutate((draft) => {
      draft.testRuns = [record, ...(draft.testRuns ?? [])].slice(0, 100);
    }),
  );
  return record;
}

/**
 * Scheduler layer: every 30s, run due enabled schedules and stamp
 * last/next run. Runs only while the server process lives.
 */
export const makeSchedulerLive = (projectDir: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const store = yield* Store;
      const tick = async () => {
        try {
          const db = await Effect.runPromise(store.db);
          const due = (db.schedules ?? []).filter(
            (s: Schedule) =>
              s.enabled && (!s.nextRunAt || new Date(s.nextRunAt).getTime() <= Date.now()),
          );
          for (const schedule of due) {
            const suite = loadSuite(projectDir, dirname(store.dbFile));
            await runSuite(store, suite, {
              ids: schedule.testIds.length ? schedule.testIds : undefined,
            });
            await Effect.runPromise(
              store.mutate((draft) => {
                const found = (draft.schedules ?? []).find((s) => s.id === schedule.id);
                if (found) {
                  found.lastRunAt = now();
                  found.nextRunAt = new Date(
                    Date.now() + found.intervalMinutes * 60_000,
                  ).toISOString();
                }
              }),
            );
          }
        } catch (e) {
          console.error(`Fharentic scheduler: ${e instanceof Error ? e.message : "tick failed"}`);
        }
      };
      const timer = setInterval(() => void tick(), 30_000);
      timer.unref?.();
      yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(timer)));
    }),
  );
