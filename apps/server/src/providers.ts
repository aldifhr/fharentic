import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import type { Step, StepTool } from "@fharentic/shared/types";
import { Context, Effect, Layer } from "effect";
import { maskedStepValue, MAX_PLANNED_STEPS, type StoredProvider, step } from "./domain.js";
import { fetchProvider, ProviderUrlError, readTextCapped } from "./provider-url.js";

/** Timeouts and caps for provider calls (ms / counts). */
const CUSTOM_PLAN_TIMEOUT_MS = 25_000;
const MODELS_TIMEOUT_MS = 8_000;
const CLI_PLAN_TIMEOUT_MS = 60_000;
const CLI_MODELS_TIMEOUT_MS = 10_000;
const MAX_MODELS = 200;

/**
 * LLM providers as Effect services, one layer per provider.
 *
 * Step *planning* is real: a custom OpenAI-compatible endpoint, or a built-in
 * CLI provider (OpenCode / Codex / Claude) when its command is installed.
 * Execution is a real Playwright run when the brief contains an http(s) URL
 * (planned steps are mapped to safe browser actions, with a labelled
 * programmed-exploration fallback), and a labelled simulation when it does
 * not.
 */

interface PlanResult {
  /** Planned steps, or null to fall back to the simulated plan. */
  readonly steps: Step[] | null;
  readonly planNote: string;
}
interface TestResult {
  readonly ok: boolean;
  readonly detail: string;
  /** Set for CLI providers so the caller can persist detection state. */
  readonly installed?: boolean;
}
export interface LlmProvider {
  readonly plan: (provider: StoredProvider, prompt: string) => Effect.Effect<PlanResult>;
  readonly test: (provider: StoredProvider) => Effect.Effect<TestResult>;
  /** Model ids this provider can run, for the composer's model list. */
  readonly listModels: (provider: StoredProvider) => Effect.Effect<string[]>;
  /** Free-form question (AI assertions); fails when the provider cannot answer. */
  readonly ask: (provider: StoredProvider, prompt: string) => Effect.Effect<string, Error>;
}

/**
 * Bare name: look it up on PATH. Absolute path: check it is an executable
 * file (locally installed CLIs, e.g. OpenCode under ~/workspace/tools, are
 * not on PATH). Anything else — leading "-", directories, shell syntax,
 * relative paths — is rejected (M7).
 */
const isAbsoluteCommandPath = (command: string): boolean =>
  command.startsWith("/") || /^[A-Za-z]:[\\/]/.test(command);

export const isValidCommand = (command: string): boolean =>
  (/^[A-Za-z0-9_][\w.-]*$/.test(command) || isAbsoluteCommandPath(command)) &&
  !/[\r\n\0]/.test(command);

const isExecutableFile = async (path: string): Promise<boolean> => {
  try {
    const info = await stat(path);
    if (!info.isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

export const commandExists = (command: string): Effect.Effect<boolean> =>
  Effect.tryPromise({
    try: async () => {
      if (!isValidCommand(command)) return false;
      if (isAbsoluteCommandPath(command)) return isExecutableFile(command);
      // `which` is not available on Windows; `where` is its equivalent.
      const finder = process.platform === "win32" ? "where" : "which";
      const found = await new Promise<string | null>((resolve) => {
        execFile(
          finder,
          process.platform === "win32" ? [command] : ["--", command],
          { timeout: 3000 },
          (err, stdout) => resolve(err ? null : stdout.trim().split(/\r?\n/)[0] || null),
        );
      });
      return found !== null && (await isExecutableFile(found));
    },
    catch: () => new Error("command check failed"),
  }).pipe(Effect.catch(() => Effect.succeed(false)));

const quoteForPowerShell = (value: string) => `'${value.replace(/'/g, "''")}'`;

const execCapture = (file: string, args: readonly string[], timeout: number): Promise<string> =>
  new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const child = execFile(
      file,
      [...args],
      { maxBuffer: 10 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (timer) clearTimeout(timer);
        if (err) {
          const detail = String(stderr ?? "").trim().slice(0, 300);
          reject(new Error(detail ? `${err.message}: ${detail}` : err.message));
          return;
        }
        resolve(String(stdout));
      },
    );
    // Non-interactive: give the child an immediate EOF on stdin, otherwise a
    // CLI that reads stdin when it is not a TTY waits forever.
    child.stdin?.end();
    timer = setTimeout(() => {
      // Killing only the direct child leaves grandchildren (npm shims,
      // powershell, opencode.exe) alive holding the stdio pipes, so the
      // callback above would never fire. Kill the whole tree, then fail fast.
      if (process.platform === "win32" && child.pid) {
        execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], () => undefined);
      } else {
        child.kill("SIGKILL");
      }
      reject(new Error(`provider command timed out after ${timeout}ms`));
    }, timeout);
    timer.unref();
  });

/**
 * Runs a provider CLI and returns its stdout. On Windows the command goes
 * through PowerShell so npm `.cmd`/`.ps1` shims work and the prompt is never
 * re-parsed by cmd.exe (each argument is single-quoted).
 */
const runCliCommand = (command: string, args: readonly string[], timeout: number): Promise<string> => {
  if (process.platform !== "win32") return execCapture(command, args, timeout);
  // `exit $LASTEXITCODE` matters: without it PowerShell reports failure
  // whenever the native CLI wrote to stderr, even when it succeeded.
  const line = [
    "&",
    quoteForPowerShell(command),
    ...args.map(quoteForPowerShell),
    "; exit $LASTEXITCODE",
  ].join(" ");
  const encoded = Buffer.from(line, "utf16le").toString("base64");
  return execCapture(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    timeout,
  );
};

const PLAN_SYSTEM_PROMPT =
  'You plan QA exploratory testing as explicit agent tooling steps. Reply ONLY with a JSON array of 6-10 objects {"label": string, "detail": string, "action": string, "tool": "navigate"|"type"|"click"|"assert"|"wait"|"scroll"|"screenshot"|"select"|"check", "target": string, "value": string}. One action per step: never combine two actions in one step. Label steps like "Open example.com/login", "Type into Email", "Click Sign In", "Check that the dashboard is visible". Assertions must state the CORRECT expected outcome implied by the charter (e.g. "Check that the cart has no item rows after reset"), never merely describe the current page; a failing assertion is how bugs are recorded. Pair every state-changing action with an assertion of its expected result. For semantic checks that selectors cannot express, use tool "assert" with value starting "AI: " followed by one short plain-English fact. Never put a real password in "value"; use "••••••••" for sensitive fields.';

const planPrompt = (prompt: string) => `${PLAN_SYSTEM_PROMPT}\n\nCharter: ${prompt}`;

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

/** Parse the tooling-step JSON a planner returns (shared by custom + CLI). */
export const parseToolingStepList = (text: string): Step[] => {
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error("provider returned no step list");
  const parsed = JSON.parse(match[0]) as Record<string, unknown>[];
  if (!Array.isArray(parsed) || !parsed.length)
    throw new Error("provider returned an empty plan");
  const fieldText = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.slice(0, max) : undefined;
  const steps = parsed
    .slice(0, MAX_PLANNED_STEPS)
    .map((x) => {
      const tool = fieldText(x.tool, 20);
      const labelText = fieldText(x.label, 200);
      const actionText = fieldText(x.action, 200);
      // Some planners put the tool name in `action` (e.g. action:"type");
      // the human label is the one to show and execute against.
      const action =
        actionText && !(tool && actionText.toLowerCase() === tool.toLowerCase())
          ? actionText
          : (labelText ?? actionText ?? "");
      const base = step(action, String(x.detail ?? "").slice(0, 1_000));
      const withTooling: Step = {
        ...base,
        ...(tool && STEP_TOOLS.includes(tool) ? { tool: tool as StepTool } : {}),
        ...(fieldText(x.target, 500) ? { target: fieldText(x.target, 500) } : {}),
        ...(fieldText(x.value, 500) ? { value: fieldText(x.value, 500) } : {}),
      };
      const value = maskedStepValue(withTooling);
      return value === undefined ? withTooling : { ...withTooling, value };
    })
    .filter((x) => x.label.trim().length > 0);
  if (!steps.length) throw new Error("provider returned an empty plan");
  return steps;
};

/** Models from an OpenAI-compatible `{data:[{id}]}` or `{models:[...]}` body. */
const parseModelIds = (text: string): string[] => {
  try {
    const data = JSON.parse(text) as { data?: unknown; models?: unknown };
    const raw = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
    const ids = raw
      .map((m) =>
        typeof m === "string" ? m : typeof (m as { id?: unknown })?.id === "string" ? (m as { id: string }).id : "",
      )
      .filter(Boolean);
    return [...new Set(ids)].slice(0, MAX_MODELS);
  } catch {
    return [];
  }
};

const listCustomModels = (p: StoredProvider): Effect.Effect<string[]> =>
  Effect.tryPromise({
    try: async () => {
      if (!p.baseUrl.trim()) return [];
      const base = p.baseUrl.replace(/\/+$/, "");
      const res = await fetchProvider(`${base}/models`, {
        headers: p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {},
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        return [];
      }
      return parseModelIds(await readTextCapped(res));
    },
    catch: () => new Error("could not list models"),
  }).pipe(Effect.catch(() => Effect.succeed(p.model ? [p.model] : [])));

const listCliModels = (p: StoredProvider): Effect.Effect<string[]> => {
  const fallback = Effect.succeed(p.model ? [p.model] : []);
  // OpenCode has a `models` subcommand; Codex/Claude do not (free text then).
  if (p.id !== "opencode") return fallback;
  return Effect.tryPromise({
    try: () => runCliCommand(p.command, ["models"], CLI_MODELS_TIMEOUT_MS),
    catch: (e) => (e instanceof Error ? e : new Error(String(e))),
  }).pipe(
    Effect.map((out) =>
      out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, MAX_MODELS),
    ),
    Effect.catch(() => fallback),
  );
};

/** Free-form question to a custom OpenAI-compatible endpoint. */
const askCustom = (p: StoredProvider, prompt: string): Effect.Effect<string, Error> =>
  Effect.tryPromise({
    try: async () => {
      if (!p.apiKey) throw new Error("no API key");
      const base = p.baseUrl.replace(/\/+$/, "");
      const res = await fetchProvider(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${p.apiKey}` },
        body: JSON.stringify({
          model: p.model,
          messages: [{ role: "user", content: prompt }],
          temperature: 0,
        }),
        signal: AbortSignal.timeout(CUSTOM_PLAN_TIMEOUT_MS),
      });
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error("provider request failed");
      }
      const data = JSON.parse(await readTextCapped(res)) as {
        choices?: { message?: { content?: string } }[];
      };
      return data.choices?.[0]?.message?.content ?? "";
    },
    catch: (e) => (e instanceof Error ? e : new Error("provider request failed")),
  });

/** Free-form question to a CLI provider (same non-interactive invocation). */
const askCli = (p: StoredProvider, prompt: string): Effect.Effect<string, Error> => {
  const args = cliArgs(p.id, prompt, p.model);
  if (!args) return Effect.fail(new Error(`${p.name} CLI is not supported`));
  return Effect.tryPromise({
    try: () => runCliCommand(p.command, args, CLI_PLAN_TIMEOUT_MS),
    catch: (e) => (e instanceof Error ? e : new Error(String(e))),
  });
};

const simulated: LlmProvider = {
  plan: () => Effect.succeed({ steps: null, planNote: "" }),
  test: () => Effect.succeed({ ok: true, detail: "Built-in simulated provider is ready." }),
  listModels: (p) => Effect.succeed(p.model ? [p.model] : []),
  ask: () => Effect.fail(new Error("the simulated provider cannot answer prompts")),
};

const planWithCustomProvider = (p: StoredProvider, prompt: string): Effect.Effect<Step[], Error> =>
  Effect.tryPromise({
    try: async () => {
      const base = p.baseUrl.replace(/\/+$/, "");
      const res = await fetchProvider(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${p.apiKey}`,
        },
        body: JSON.stringify({
          model: p.model,
          messages: [
            {
              role: "system",
              content: PLAN_SYSTEM_PROMPT,
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.3,
        }),
        signal: AbortSignal.timeout(CUSTOM_PLAN_TIMEOUT_MS),
      });
      // Never surface the upstream status/body: it may describe an internal
      // service the URL was pointed at (H1).
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error("provider request failed");
      }
      const data = JSON.parse(await readTextCapped(res)) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = data.choices?.[0]?.message?.content ?? "";
      return parseToolingStepList(text);
    },
    catch: (e) => (e instanceof Error ? e : new Error("provider request failed")),
  });

const custom: LlmProvider = {
  plan: (provider, prompt) =>    provider.apiKey
      ? planWithCustomProvider(provider, prompt).pipe(
          Effect.map((steps) => ({
            steps,
            planNote: "",
          })),
          Effect.catch((e) =>
            Effect.succeed({
              steps: null,
              planNote:
                e instanceof ProviderUrlError
                  ? `Provider URL blocked by the SSRF policy; fell back to the simulated plan. (${e.message})`
                  : "Provider planning failed; fell back to the simulated plan.",
            }),
          ),
        )
      : Effect.succeed({ steps: null, planNote: "" }),
  test: (p) =>
    Effect.tryPromise({
      try: async () => {
        const base = p.baseUrl.replace(/\/+$/, "");
        const r = await fetchProvider(`${base}/models`, {
          headers: p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {},
          signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
        });
        const ok = r.ok;
        await r.body?.cancel().catch(() => undefined);
        return {
          ok,
          detail: ok
            ? "Provider endpoint is reachable."
            : "Provider endpoint did not return a successful response.",
        };
      },
      catch: (e) => (e instanceof Error ? e : new Error("provider request failed")),
    }).pipe(
      Effect.catch((e) =>
        Effect.succeed({
          ok: false,
          detail:
            e instanceof ProviderUrlError ? e.message : "Could not reach the provider endpoint.",
        }),
      ),
    ),
  listModels: (p) => listCustomModels(p),
  ask: askCustom,
};

/** Non-interactive invocation per built-in CLI provider. */
const cliArgs = (id: string, prompt: string, model: string): string[] | null => {
  const modelFlag = model ? ["--model", model] : [];
  switch (id) {
    case "opencode":
      // --auto approves non-denied permissions; --archived keeps scripted
      // sessions out of the user's session list.
      return ["run", "--auto", "--archived", ...modelFlag, prompt];
    case "codex":
      return ["exec", ...(model ? ["-m", model] : []), prompt];
    case "claude":
      return ["-p", ...modelFlag, prompt];
    default:
      return null;
  }
};

/** CLI provider: real step planning; run execution follows the shared engine. */
const cli = (): LlmProvider => ({
  plan: (provider, prompt) => {
    const args = cliArgs(provider.id, planPrompt(prompt), provider.model);
    if (!args) {
      return Effect.succeed({
        steps: null,
        planNote: `${provider.name} CLI execution is not wired yet; this run is simulated.`,
      });
    }
    return Effect.tryPromise({
      try: () => runCliCommand(provider.command, args, CLI_PLAN_TIMEOUT_MS).then(parseToolingStepList),
      catch: (e) => (e instanceof Error ? e : new Error(String(e))),
    }).pipe(
      Effect.map((steps) => ({
        steps,
        planNote: "",
      })),
      Effect.catch(() =>
        Effect.succeed({
          steps: null,
          planNote: `${provider.name} CLI planning failed; fell back to the simulated plan.`,
        }),
      ),
    );
  },
  test: (p) =>
    commandExists(p.command).pipe(
      Effect.map((found) => ({
        ok: found,
        installed: found,
        detail: found
          ? `Command "${p.command}" found on this machine.`
          : `Command "${p.command}" not found on this machine.`,
      })),
    ),
  listModels: (p) => listCliModels(p),
  ask: askCli,
});

export class SimulatedProvider extends Context.Service<SimulatedProvider, LlmProvider>()(
  "fharentic/SimulatedProvider",
) {}
export class CustomProvider extends Context.Service<CustomProvider, LlmProvider>()(
  "fharentic/CustomProvider",
) {}
export class OpenCodeProvider extends Context.Service<OpenCodeProvider, LlmProvider>()(
  "fharentic/OpenCodeProvider",
) {}
export class CodexProvider extends Context.Service<CodexProvider, LlmProvider>()(
  "fharentic/CodexProvider",
) {}
export class ClaudeProvider extends Context.Service<ClaudeProvider, LlmProvider>()(
  "fharentic/ClaudeProvider",
) {}

const SimulatedProviderLive = Layer.succeed(SimulatedProvider, simulated);
const CustomProviderLive = Layer.succeed(CustomProvider, custom);
const OpenCodeProviderLive = Layer.succeed(OpenCodeProvider, cli());
const CodexProviderLive = Layer.succeed(CodexProvider, cli());
const ClaudeProviderLive = Layer.succeed(ClaudeProvider, cli());

/** Picks the provider service for a stored provider record. */
export class ProviderRegistry extends Context.Service<
  ProviderRegistry,
  { readonly forProvider: (p: StoredProvider) => LlmProvider }
>()("fharentic/ProviderRegistry") {}

export const ProviderRegistryLive = Layer.effect(
  ProviderRegistry,
  Effect.gen(function* () {
    const simulatedSvc = yield* SimulatedProvider;
    const customSvc = yield* CustomProvider;
    const byId: Record<string, LlmProvider> = {
      opencode: yield* OpenCodeProvider,
      codex: yield* CodexProvider,
      claude: yield* ClaudeProvider,
    };
    const genericCli = cli();
    return {
      forProvider: (p: StoredProvider): LlmProvider => {
        if (p.kind === "simulated") return simulatedSvc;
        if (p.kind === "custom") return customSvc;
        return byId[p.id] ?? genericCli;
      },
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      SimulatedProviderLive,
      CustomProviderLive,
      OpenCodeProviderLive,
      CodexProviderLive,
      ClaudeProviderLive,
    ),
  ),
);
