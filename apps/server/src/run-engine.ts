import { Context, Effect, type Fiber, Layer } from "effect";
import { id, now, simulatedFindings } from "./domain.js";
import { Store } from "./store.js";

/**
 * Simulated run engine. A run advances through planned steps on a timer and
 * produces findings derived from the prompt keywords; the UI labels this
 * honestly as a simulated run. Replacing this fiber with a real browser /
 * provider execution is the next milestone, not a v1 claim.
 */
export class RunEngine extends Context.Service<
  RunEngine,
  { readonly start: (sessionId: string) => Effect.Effect<void> }
>()("fharentic/RunEngine") {}

export const RunEngineLive = Layer.effect(
  RunEngine,
  Effect.gen(function* () {
    const store = yield* Store;
    const fibers = new Map<string, Fiber.Fiber<void>>();

    const tick = (sessionId: string, started: number) =>
      Effect.gen(function* () {
        const db = yield* store.db;
        const current = db.sessions.find((s) => s.id === sessionId);
        if (!current) return true;
        const running = current.steps.find((s) => s.status === "running");
        if (running) {
          running.status = "done";
          running.at = now();
        }
        const next = current.steps.find((s) => s.status === "pending");
        let done = false;
        if (next) {
          next.status = "running";
          next.at = now();
        } else {
          current.status = "completed";
          current.durationSec = Math.max(1, Math.round((Date.now() - started) / 1000));
          if (current.findings.length === 0) current.findings = simulatedFindings(current.prompt);
          current.testCases = current.testCases.map((tc, i) => ({
            ...tc,
            status:
              tc.status !== "untested"
                ? tc.status
                : i === 1 && current.findings.length
                  ? "fail"
                  : "pass",
          }));
          current.summary =
            `Simulated run finished: ${current.steps.length} steps, ${current.findings.length} finding(s). ` +
            "Connect an AI provider and a real browser to replace this simulation.";
          current.messages.push({
            id: id(),
            role: "agent",
            text: current.summary,
            at: now(),
          });
          done = true;
        }
        current.updatedAt = now();
        yield* store.save;
        return done;
      });

    const loop = (sessionId: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        // tick failures surface as ApiError; the catch in start() logs them
        const started = Date.now();
        let done = yield* tick(sessionId, started);
        while (!done) {
          yield* Effect.sleep("1400 millis");
          done = yield* tick(sessionId, started);
        }
        fibers.delete(sessionId);
      }).pipe(Effect.catch((e) => Effect.logError(e)));

    return {
      start: (sessionId: string) =>
        Effect.gen(function* () {
          if (fibers.has(sessionId)) return;
          const fiber = yield* Effect.forkDetach(loop(sessionId));
          fibers.set(sessionId, fiber);
        }),
    };
  }),
);
