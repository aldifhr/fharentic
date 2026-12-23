import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Effect, Layer, ManagedRuntime } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { step } from "../src/domain.js";
import { ApiError } from "../src/errors.js";
import { makeRunEngineLive, RunEngine, runTick } from "../src/run-engine.js";
import { makeStoreLive, Store } from "../src/store.js";

/** H2 regression tests: tick failure, follow-up race, normal completion. */
const dir = mkdtempSync(join(tmpdir(), "fharentic-engine-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const waitFor = async (check: () => Promise<boolean>, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("waitFor timed out");
};

const setup = (
  name: string,
  tick: NonNullable<Parameters<typeof makeRunEngineLive>[0]>["tick"],
) => {
  const dbFile = join(dir, name);
  const store = makeStoreLive(dbFile).pipe(
    Layer.provideMerge(SqliteClient.layer({ filename: dbFile })),
  );
  const engine = makeRunEngineLive({ tickIntervalMs: 1, tick }).pipe(Layer.provide(store));
  const runtime = ManagedRuntime.make(Layer.mergeAll(store, engine));
  const prepare = (steps: ReturnType<typeof step>[]) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const storeSvc = yield* Store;
        return yield* storeSvc.mutate((draft) => {
          const session = draft.sessions[0];
          if (!session) throw new Error("seed session missing");
          session.status = "running";
          session.steps = steps;
          session.findings = [];
          session.summary = "";
          return session.id;
        });
      }),
    );
  const sessionState = (sessionId: string) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const storeSvc = yield* Store;
        const db = yield* storeSvc.db;
        return db.sessions.find((s) => s.id === sessionId);
      }),
    );
  const start = (sessionId: string) =>
    runtime.runPromise(
      Effect.gen(function* () {
        const engineSvc = yield* RunEngine;
        yield* engineSvc.start(sessionId);
      }),
    );
  return { runtime, prepare, sessionState, start };
};

describe("RunEngine (H2)", () => {
  it("a failed tick marks the session failed, and a follow-up run can complete it", async () => {
    let calls = 0;
    const { runtime, prepare, sessionState, start } = setup("fail.db", (store, id, started) => {
      calls += 1;
      if (calls === 1) return Effect.fail(new ApiError(500, "internal error"));
      return runTick(store, id, started);
    });
    try {
      const running = step("First", "detail", "running");
      const pending = step("Second", "detail");
      const sessionId = await prepare([running, pending]);
      await start(sessionId);
      await waitFor(async () => (await sessionState(sessionId))?.status === "failed");
      const failed = await sessionState(sessionId);
      expect(failed?.steps.find((s) => s.id === running.id)?.status).toBe("failed");
      expect(failed?.steps.find((s) => s.id === running.id)?.result).toContain("error");
      expect(failed?.steps.find((s) => s.id === pending.id)?.status).toBe("pending");
      expect(failed?.summary).toContain("run failed");
      expect(failed?.messages.at(-1)?.text).toContain("run failed");

      // Follow-up (what POST /messages does): new pending step + running + start.
      // Before the fix the stale fiber entry made this start() a no-op forever.
      await runtime.runPromise(
        Effect.gen(function* () {
          const storeSvc = yield* Store;
          yield* storeSvc.mutate((draft) => {
            const session = draft.sessions.find((s) => s.id === sessionId);
            if (!session) throw new Error("session missing");
            session.steps.push(step("Follow-up", "detail"));
            session.status = "running";
          });
        }),
      );
      await start(sessionId);
      await waitFor(async () => (await sessionState(sessionId))?.status === "completed");
      const completed = await sessionState(sessionId);
      expect(completed?.steps.every((s) => s.status === "done" || s.status === "failed")).toBe(
        true,
      );
      expect(completed?.summary).toContain("Simulated run finished");
    } finally {
      await runtime.dispose();
    }
  });

  it("pending work landing after the final tick is not swallowed", async () => {
    let calls = 0;
    const { runtime, prepare, sessionState, start } = setup("race.db", (store, id, started) => {
      calls += 1;
      if (calls === 1) {
        // Final tick reports done, but a follow-up step landed meanwhile.
        return store
          .mutate((draft) => {
            const session = draft.sessions.find((s) => s.id === id);
            session?.steps.push(step("Follow-up", "detail"));
          })
          .pipe(Effect.as(true));
      }
      return runTick(store, id, started);
    });
    try {
      const sessionId = await prepare([step("Only", "detail", "done")]);
      await start(sessionId);
      await waitFor(async () => (await sessionState(sessionId))?.status === "completed");
      const completed = await sessionState(sessionId);
      expect(calls).toBeGreaterThanOrEqual(3);
      expect(completed?.steps).toHaveLength(2);
      expect(completed?.steps.every((s) => s.status === "done")).toBe(true);
    } finally {
      await runtime.dispose();
    }
  });

  it("normal run completes; duplicate start is a no-op", async () => {
    const { runtime, prepare, sessionState, start } = setup("normal.db", runTick);
    try {
      const sessionId = await prepare([step("A", "detail"), step("B", "detail")]);
      await Promise.all([start(sessionId), start(sessionId), start(sessionId)]);
      await waitFor(async () => (await sessionState(sessionId))?.status === "completed");
      const completed = await sessionState(sessionId);
      expect(completed?.steps.every((s) => s.status === "done")).toBe(true);
      expect(completed?.findings.length).toBeGreaterThan(0);
    } finally {
      await runtime.dispose();
    }
  });
});
