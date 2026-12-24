import { dirname, join } from "node:path";
import type { Step } from "@fharentic/shared/types";
import { Cause, Context, Effect, Exit, type Fiber, Layer } from "effect";
import { auditAccessibilityUrl } from "./accessibility.js";
import { classifyFinding, inferTestCaseKind } from "./analysis.js";
import { id, now, type StoredSession, simulatedFindings, simulatedStepResult } from "./domain.js";
import type { ApiError } from "./errors.js";
import {
  extractCredentials,
  type RealRunOptions,
  type RealRunResult,
  runRealExploration,
} from "./real-run.js";
import { Store, type StoreShape } from "./store.js";

/**
 * Run engine. A brief with an http(s) URL runs for real: Playwright
 * Chromium (see real-run.ts) with video/console/network capture, streamed
 * into the session as it progresses. A brief without a URL keeps the
 * honestly-labelled simulated run: planned steps advance on a timer and
 * findings are keyword-derived. Follow-up messages re-run the session;
 * a real re-run overwrites the preview video and replaces
 * steps/console/network with the latest run (messages/findings keep
 * history, findings deduplicated by title).
 *
 * Failure handling (H2): the fiber registry entry is removed on every exit
 * path (success, typed failure, defect, interruption) via onExit, a failed
 * tick/run marks the session failed instead of leaving it "running"
 * forever, and a follow-up that lands during or just after a run is
 * picked up again (rerun flag + pending-work re-check).
 */
/** Extra context for one run, passed in memory (never persisted). */
export interface RunStartOptions {
  /** Ask the provider for a fresh plan when the session has no pending steps. */
  planner?: (prompt: string) => Effect.Effect<Step[] | null>;
  /** Ask the provider a free-form question (AI assertions); answer is raw text. */
  ask?: (prompt: string) => Effect.Effect<string, Error>;
  /** Test credentials for this run only; never written to the store. */
  credentials?: { username?: string; password?: string };
}

export class RunEngine extends Context.Service<
  RunEngine,
  { readonly start: (sessionId: string, options?: RunStartOptions) => Effect.Effect<void> }
>()("fharentic/RunEngine") {}

type Tick = (
  store: StoreShape,
  sessionId: string,
  started: number,
) => Effect.Effect<boolean, ApiError>;

/** One simulated tick: advance one step, or finish the run. Returns done. */
export const runTick: Tick = (store, sessionId, started) =>
  store.mutate((draft) => {
    const current = draft.sessions.find((s) => s.id === sessionId);
    if (!current) return true;
    const running = current.steps.find((s) => s.status === "running");
    if (running) {
      running.status = "done";
      running.at = now();
      running.offsetMs = Date.now() - started;
      running.problem = false;
      // Honest simulated observation for the timeline detail view.
      running.result ??= simulatedStepResult(running);
    }
    const next = current.steps.find((s) => s.status === "pending");
    let done = false;
    if (next) {
      next.status = "running";
      next.at = now();
      next.offsetMs = Date.now() - started;
    } else {
      // Steps finished outside a tick (e.g. pre-done) still get an observation.
      for (const s of current.steps) {
        if (s.status === "done") {
          s.result ??= simulatedStepResult(s);
          s.offsetMs ??= Date.now() - started;
          s.problem ??= false;
        }
      }
      current.status = "completed";
      current.runMode = "simulated";
      current.simulated = true;
      current.video = null;
      current.videoPath = null;
      current.consoleLogs = [];
      current.networkLogs = [];
      current.durationSec = Math.max(1, Math.round((Date.now() - started) / 1000));
      const generated = current.findings.length === 0;
      if (generated) current.findings = simulatedFindings(current.prompt);
      current.testCases = current.testCases.map((tc, i) => {
        const status =
          tc.status !== "untested"
            ? tc.status
            : i === 1 && current.findings.length
              ? "fail"
              : "untested";
        // The failing case links explicitly to the simulated finding
        // that failed it (first generated finding), keeping prior links.
        const link =
          generated && status === "fail" && current.findings[0]
            ? [...new Set([...(tc.linkedFindingIds ?? []), current.findings[0].id])]
            : tc.linkedFindingIds;
        return { ...tc, status, ...(link ? { linkedFindingIds: link } : {}) };
      });
      current.summary =
        `Simulated run finished: ${current.steps.length} steps, ${current.findings.length} finding(s), ` +
        "0 console entries, 0 network requests. Add an http(s) URL to the brief for a real " +
        "Playwright run with preview video, console and network capture.";
      current.messages.push({
        id: id(),
        role: "agent",
        text: current.summary,
        at: now(),
      });
      done = true;
    }
    current.updatedAt = now();
    return done;
  });

export interface RunEngineOptions {
  readonly tickIntervalMs?: number;
  /** Injectable for tests (failure / race simulation); defaults to runTick. */
  readonly tick?: Tick;
  /** Injectable real runner for tests; defaults to Playwright exploration. */
  readonly realRunner?: (options: RealRunOptions) => Promise<RealRunResult>;
  /** Data dir for videos/screenshots; defaults to the store DB directory. */
  readonly dataDir?: string;
}

export const makeRunEngineLive = (options: RunEngineOptions = {}) =>
  Layer.effect(
    RunEngine,
    Effect.gen(function* () {
      const store = yield* Store;
      const tick = options.tick ?? runTick;
      const realRunner = options.realRunner ?? runRealExploration;
      const intervalMs = options.tickIntervalMs ?? 1400;
      interface Entry {
        fiber?: Fiber.Fiber<void>;
        rerun?: boolean;
        options?: RunStartOptions;
      }
      const fibers = new Map<string, Entry>();

      const hasPendingWork = (sessionId: string) =>
        store.db.pipe(
          Effect.map((db) => {
            const session = db.sessions.find((s) => s.id === sessionId);
            if (session?.status !== "running") return false;
            if (session.runMode === "real" && session.targetUrl) return true;
            return session.steps.some((s) => s.status === "pending" || s.status === "running");
          }),
        );

      const markFailed = (sessionId: string) =>
        store
          .mutate((draft) => {
            const session = draft.sessions.find((s) => s.id === sessionId);
            if (!session) return;
            const real = session.runMode === "real";
            session.status = "failed";
            for (const step of session.steps) {
              if (step.status === "running") {
                step.status = "failed";
                step.at = now();
                step.problem = true;
                step.result = real
                  ? "Real run stopped: the run engine hit an error before this step finished."
                  : "Simulated run stopped: the run engine hit an error before this step finished.";
              }
            }
            session.summary = real
              ? "Real run failed: the run engine hit an error and stopped. " +
                "Send a follow-up message to run it again."
              : "Simulated run failed: the run engine hit an error and stopped. " +
                "Send a follow-up message to run the remaining steps again.";
            session.messages.push({
              id: id(),
              role: "agent",
              text: session.summary,
              at: now(),
            });
            session.updatedAt = now();
          })
          .pipe(
            Effect.catchCause(() =>
              Effect.logError("run engine: could not mark session as failed"),
            ),
          );

      /** Execute one real Playwright run and persist progress + result. */
      const executeReal = (session: StoredSession, startOptions: RunStartOptions = {}) =>
        Effect.gen(function* () {
          const targetUrl = session.targetUrl as string;
          const storedBrief = session.messages
            .filter((m) => m.role === "user")
            .map((m) => m.text)
            .join("\n");
          // Credentials are appended to the brief in memory only: they must
          // never reach the store, the messages or the logs.
          const credentialBrief = [
            startOptions.credentials?.username
              ? `username: ${startOptions.credentials.username}`
              : "",
            startOptions.credentials?.password
              ? `password: ${startOptions.credentials.password}`
              : "",
          ]
            .filter(Boolean)
            .join("\n");
          const brief = [storedBrief, credentialBrief].filter(Boolean).join("\n");
          // Always keep a save target for signed-in briefs, so a fresh
          // password login refreshes the saved state; only preload it when
          // this run does not bring its own password.
          const hasPassword = Boolean(extractCredentials(brief || session.prompt).password);
          const wantsSignIn = /\b(login|log in|sign[ -]?in|password|credentials?)\b/i.test(
            brief || session.prompt,
          );
          const authStatePath = wantsSignIn
            ? join(
                options.dataDir ?? dirname(store.dbFile),
                "auth",
                `${(session.workspace || "default").replace(/[^a-zA-Z0-9._-]/g, "_")}.json`,
              )
            : null;
          const loadAuthState = !hasPassword;
          let plannedSteps = session.steps.filter((s) => s.status === "pending");
          // A follow-up or a credential re-run has no pending steps left:
          // plan again with the new context instead of only re-exploring.
          if (!plannedSteps.length && startOptions.planner) {
            const fresh = yield* startOptions.planner(brief || session.prompt).pipe(
              Effect.catch(() => Effect.succeed(null)),
            );
            if (fresh?.length) {
              plannedSteps = fresh;
              yield* store.mutate((draft) => {
                const current = draft.sessions.find((s) => s.id === session.id);
                if (!current) return;
                current.steps = fresh;
                current.status = "running";
                current.updatedAt = now();
              });
            }
          }
          const userMessagesAtStart = session.messages.filter((m) => m.role === "user").length;
          const runOnce = (planned: readonly import("@fharentic/shared/types").Step[] | null) =>
            realRunner({
              sessionId: session.id,
              brief: brief || session.prompt,
              targetUrl,
              dataDir: options.dataDir ?? dirname(store.dbFile),
              plannedSteps: planned,
              authStatePath,
              loadAuthState,
            });
          const planner = startOptions.planner;
          const asker = startOptions.ask;
          const result = yield* Effect.tryPromise({
            try: () =>
              realRunner({
                sessionId: session.id,
                brief: brief || session.prompt,
                targetUrl,
                dataDir: options.dataDir ?? dirname(store.dbFile),
                plannedSteps: plannedSteps.length ? plannedSteps : null,
                ...(planner
                  ? {
                      planner: (p: string) => Effect.runPromise(planner(p)),
                    }
                  : {}),
                ...(asker
                  ? {
                      ask: (p: string) => Effect.runPromise(asker(p)),
                    }
                  : {}),
                authStatePath,
                loadAuthState,
                onProgress: async (snapshot) => {
                  await Effect.runPromise(
                    store.mutate((draft) => {
                      const current = draft.sessions.find((s) => s.id === session.id);
                      if (!current) return;
                      current.steps = snapshot.steps;
                      current.consoleLogs = snapshot.consoleLogs;
                      current.networkLogs = snapshot.networkLogs;
                      current.status = "running";
                      current.updatedAt = now();
                    }),
                  ).catch(() => undefined);
                },
              }),
            catch: (e) => (e instanceof Error ? e : new Error("real run failed")),
          });
          let accessibilityNote = "";
          let blockedNote = "";
          yield* Effect.promise(async () => {
            // Reproduction: functional findings must reappear in a second
            // clean run before they count as confirmed.
            const functional = result.findings.filter(
              (f) => (f.classification ?? classifyFinding(f)) === "application",
            );
            if (functional.length && result.loadOk) {
              try {
                const second = await runOnce(plannedSteps.length ? plannedSteps : null);
                const secondTitles = new Set(second.findings.map((f) => f.title));
                for (const f of result.findings) {
                  f.classification ??= classifyFinding(f);
                  if (f.classification === "application") {
                    f.reproduction = secondTitles.has(f.title)
                      ? "confirmed"
                      : second.loadOk
                        ? "not-reproduced"
                        : "unconfirmed";
                  }
                }
              } catch {
                for (const f of functional) f.reproduction = "unconfirmed";
              }
            } else {
              for (const f of result.findings) {
                f.classification ??= classifyFinding(f);
                f.reproduction ??= "unconfirmed";
              }
            }
            // Accessibility briefs get an axe-core audit on the target state.

            if (
              (/accessib|a11y|wcag/i.test(brief || session.prompt) ||
                session.mode === "Accessibility") &&
              result.loadOk
            ) {
              try {
                const report = await auditAccessibilityUrl(targetUrl);
                const known = new Set(result.findings.map((f) => f.title));
                for (const f of report.findings) {
                  if (!known.has(f.title)) result.findings.push(f);
                }
                accessibilityNote =
                  ` Accessibility audit (axe-core, WCAG 2.2 AA tags): ` +
                  `${report.violations.length} violation rule(s), ${report.incomplete.length} advisory, ` +
                  `${report.coverageGaps.length} coverage gap(s), ${report.keyboard.tabStops} keyboard tab stop(s) checked.`;
              } catch (e) {
                accessibilityNote = ` Accessibility audit could not run: ${e instanceof Error ? e.message.split("\n")[0] : String(e)} (coverage gap).`;
              }
            }
            const needsAuth = /\b(login|log in|sign[ -]?in|password|credentials?)\b/i.test(
              brief || session.prompt,
            );
            blockedNote = !result.loadOk
              ? " Blocked: the target could not be loaded, so flows beyond navigation were not exercised."
              : needsAuth && !extractCredentials(brief || session.prompt).password
                ? " Blocked for signed-in flows: the brief names sign-in but gives no credentials, so authenticated areas were not exercised."
                : "";
          });
          yield* store.mutate((draft) => {
            const current = draft.sessions.find((s) => s.id === session.id);
            if (!current) return;
            current.steps = result.steps;
            current.consoleLogs = result.consoleLogs;
            current.networkLogs = result.networkLogs;
            current.runMode = "real";
            current.simulated = false;
            current.videoPath = result.videoPath;
            current.video = result.videoPath
              ? {
                  url: `/api/sessions/${current.id}/video`,
                  durationSec: result.videoDurationSec,
                }
              : null;
            current.durationSec = result.durationSec;
            // A follow-up that landed mid-run keeps the session running;
            // the fiber finalizer restarts the engine for it.
            const hasNewFollowUp =
              current.messages.filter((m) => m.role === "user").length > userMessagesAtStart;
            current.status = hasNewFollowUp ? "running" : result.status;
            const knownTitles = new Set(current.findings.map((f) => f.title));
            for (const finding of result.findings) {
              if (!knownTitles.has(finding.title)) current.findings.push(finding);
            }
            const firstFinding =
              result.findings.find(
                (f) => (f.classification ?? classifyFinding(f)) === "application",
              ) ?? result.findings[0];
            current.testCases = current.testCases.map((tc) => {
              const kind = tc.kind ?? inferTestCaseKind(tc.title);
              let status: typeof tc.status = tc.status;
              let note = tc.note;
              if (kind === "console-network") {
                const origin = (() => {
                  try {
                    return new URL(session.targetUrl ?? "").origin;
                  } catch {
                    return "";
                  }
                })();
                const errors = result.consoleLogs.filter(
                  (l) =>
                    l.level === "error" &&
                    !/^Failed to load resource|Permissions policy violation/.test(l.text),
                ).length;
                const failed = result.networkLogs.filter((l) => {
                  if (l.status === null || l.status < 400) return false;
                  try {
                    return new URL(l.url).origin === origin;
                  } catch {
                    return true;
                  }
                }).length;
                status = errors || failed ? "fail" : "pass";
                note =
                  errors || failed
                    ? `${errors} console error(s), ${failed} first-party failed request(s).`
                    : "No first-party console or network errors.";
              } else if (kind === "main-flow") {
                status =
                  result.loadOk && !result.steps.some((s) => s.status === "failed")
                    ? "pass"
                    : "fail";
                note = !result.loadOk
                  ? "Real run could not load the target page."
                  : status === "pass"
                    ? "Real run loaded the target and executed the main flow."
                    : "The main flow had failed steps; see the run steps.";
              } else if (kind === "invalid-input") {
                if (!result.formSeen) {
                  status = "blocked";
                  note = "Not exercised: the run did not fill or submit a form.";
                } else {
                  const problem = result.steps.some((s) => s.problem && s.tool === "click");
                  status = problem ? "fail" : "pass";
                  note = problem
                    ? "Submitting the form produced console/network error evidence."
                    : "Form filled with safe example values without error evidence.";
                }
              } else if (kind === "sign-in") {
                const creds = extractCredentials(brief || session.prompt);
                // Structural detection first (password typed, then a click),
                // label match as fallback — planner labels can be degenerate.
                const passwordAt = result.steps.findIndex(
                  (s) =>
                    s.tool === "type" &&
                    /password/i.test(`${s.label} ${s.target ?? ""}`),
                );
                const signInStep =
                  (passwordAt >= 0
                    ? result.steps
                        .slice(passwordAt + 1)
                        .find((s) => s.tool === "click")
                    : undefined) ??
                  result.steps.find(
                    (s) => s.tool === "click" && /sign ?in|log ?in|login/i.test(s.label),
                  );
                if (!creds.password) {
                  status = "blocked";
                  note = "Blocked: the brief names sign-in but gives no password.";
                } else if (!signInStep) {
                  status = "untested";
                  note = "Not exercised: no sign-in step ran.";
                } else if (signInStep.status === "failed") {
                  status = "fail";
                  note = "Sign-in submission failed; see the run steps.";
                } else {
                  status = "pass";
                  note = "Sign-in was submitted successfully.";
                }
              } else if (kind === "empty-state") {
                if (!result.mainContentOk) {
                  status = "blocked";
                  note = "Blocked: main content did not render readable text.";
                } else {
                  status = "untested";
                  note = "Not exercised: no empty-state step ran.";
                }
              } else if (kind === "double-submit") {
                status = "blocked";
                note =
                  "Not exercised: exploration never submits orders/payments or double-submits.";
              }
              if (status === "untested" && !note) note = "Not exercised by this run.";
              const linkedFindingIds =
                status === "fail" && firstFinding
                  ? [...new Set([...(tc.linkedFindingIds ?? []), firstFinding.id])]
                  : tc.linkedFindingIds;
              return {
                ...tc,
                status,
                note,
                ...(linkedFindingIds ? { linkedFindingIds } : {}),
              };
            });
            current.summary = result.summary + accessibilityNote + blockedNote;
            current.messages.push({
              id: id(),
              role: "agent",
              text: current.summary,
              at: now(),
            });
            current.updatedAt = now();
          });
        });

      const start = (sessionId: string, options: RunStartOptions = {}): Effect.Effect<void> =>
        Effect.gen(function* () {
          const existing = fibers.get(sessionId);
          if (existing) {
            // A follow-up landed mid-run: re-run once this run exits.
            existing.rerun = true;
            existing.options = options;
            return;
          }
          const entry: Entry = { options };
          fibers.set(sessionId, entry);
          const loop = Effect.gen(function* () {
            const db = yield* store.db;
            const session = db.sessions.find((s) => s.id === sessionId);
            if (!session) return;
            if (session.runMode === "real" && session.targetUrl) {
              yield* executeReal(session, entry.options);
              return;
            }
            const started = Date.now();
            let done = false;
            while (!done) {
              done = yield* tick(store, sessionId, started);
              // Follow-up race: new pending steps may have landed after
              // the final tick; do not exit while work remains.
              if (done && (yield* hasPendingWork(sessionId))) done = false;
              if (!done) yield* Effect.sleep(`${intervalMs} millis`);
            }
          }).pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.failCause(cause as Cause.Cause<never>)
                : Effect.logError("run engine: run failed; marking session failed").pipe(
                    Effect.flatMap(() => markFailed(sessionId)),
                  ),
            ),
            Effect.onExit((exit) =>
              Effect.gen(function* () {
                if (fibers.get(sessionId) === entry) fibers.delete(sessionId);
                // Last-window race: a follow-up arrived after the loop's
                // pending check but before this finalizer ran, and its
                // start() saw the registry entry and returned. Restart.
                if (
                  Exit.isSuccess(exit) &&
                  (entry.rerun || (yield* hasPendingWork(sessionId))) &&
                  (yield* hasPendingWork(sessionId))
                ) {
                  yield* start(sessionId, entry.options);
                }
              }),
            ),
          );
          entry.fiber = yield* Effect.forkDetach(loop);
        });

      return { start };
    }),
  );

export const RunEngineLive = makeRunEngineLive();
