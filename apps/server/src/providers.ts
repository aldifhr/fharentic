import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import type { Step, StepTool } from "@fharentic/shared/types";
import { Context, Effect, Layer } from "effect";
import { maskedStepValue, type StoredProvider, step } from "./domain.js";
import { fetchProvider, ProviderUrlError, readTextCapped } from "./provider-url.js";

/**
 * LLM providers as Effect services, one layer per provider.
 *
 * Honesty: step *planning* can call a real custom OpenAI-compatible
 * endpoint. Execution is a real Playwright run when the brief contains an
 * http(s) URL (planned steps are mapped to safe browser actions, with a
 * labelled programmed-exploration fallback), and a labelled simulation
 * when it does not. CLI providers (OpenCode / Codex / Claude) only report
 * whether their command exists — no CLI execution is wired or claimed.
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
}

/**
 * Bare name: look it up on PATH. Absolute path: check it is an executable
 * file (locally installed CLIs, e.g. OpenCode under ~/workspace/tools, are
 * not on PATH). Anything else — leading "-", directories, shell syntax,
 * relative paths — is rejected (M7).
 */
export const isValidCommand = (command: string): boolean =>
  /^[A-Za-z0-9_][\w.-]*$/.test(command) || /^\/[\w./-]+$/.test(command);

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
      if (command.startsWith("/")) return isExecutableFile(command);
      const found = await new Promise<string | null>((resolve) => {
        execFile("which", ["--", command], { timeout: 3000 }, (err, stdout) =>
          resolve(err ? null : stdout.trim().split("\n")[0] || null),
        );
      });
      return found !== null && (await isExecutableFile(found));
    },
    catch: () => new Error("command check failed"),
  }).pipe(Effect.catch(() => Effect.succeed(false)));

const simulated: LlmProvider = {
  plan: () => Effect.succeed({ steps: null, planNote: "" }),
  test: () => Effect.succeed({ ok: true, detail: "Built-in simulated provider is ready." }),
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
              content:
                'You plan QA exploratory testing as explicit agent tooling steps. Reply ONLY with a JSON array of 6-10 objects {"label": string, "detail": string, "action": string, "tool": "navigate"|"type"|"click"|"assert"|"wait"|"scroll"|"screenshot"|"select"|"check", "target": string, "value": string}. Label steps like "Open example.com/login", "Type into Email", "Click Sign In", "Check that the dashboard is visible". Never put a real password in "value"; use "••••••••" for sensitive fields.',
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.3,
        }),
        signal: AbortSignal.timeout(25_000),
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
      const match = text.match(/\[[\s\S]*\]/);
      if (!match) throw new Error("provider returned no step list");
      const parsed = JSON.parse(match[0]) as Record<string, unknown>[];
      if (!Array.isArray(parsed) || !parsed.length)
        throw new Error("provider returned an empty plan");
      const tools: readonly string[] = [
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
      const fieldText = (v: unknown, max: number) =>
        typeof v === "string" && v.trim() ? v.slice(0, max) : undefined;
      const steps = parsed
        .slice(0, 10)
        .map((x) => {
          const action = fieldText(x.action, 200) ?? fieldText(x.label, 200) ?? "";
          const base = step(action, String(x.detail ?? "").slice(0, 1_000));
          const tool = fieldText(x.tool, 20);
          const withTooling: Step = {
            ...base,
            ...(tool && tools.includes(tool) ? { tool: tool as StepTool } : {}),
            ...(fieldText(x.target, 500) ? { target: fieldText(x.target, 500) } : {}),
            ...(fieldText(x.value, 500) ? { value: fieldText(x.value, 500) } : {}),
          };
          const value = maskedStepValue(withTooling);
          return value === undefined ? withTooling : { ...withTooling, value };
        })
        .filter((x) => x.label.trim().length > 0);
      if (!steps.length) throw new Error("provider returned an empty plan");
      return steps;
    },
    catch: (e) => (e instanceof Error ? e : new Error("provider request failed")),
  });

const custom: LlmProvider = {
  plan: (provider, prompt) =>
    provider.apiKey
      ? planWithCustomProvider(provider, prompt).pipe(
          Effect.map((steps) => ({
            steps,
            planNote: `Steps planned by ${provider.name} (${provider.model}). With an http(s) URL in the brief they execute in a real browser; without one the run is simulated.`,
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
          signal: AbortSignal.timeout(8000),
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
};

/** CLI provider: detection only, CLI execution is not wired. */
const cli = (): LlmProvider => ({
  plan: (provider) =>
    Effect.succeed({
      steps: null,
      planNote: `${provider.name} CLI execution is not wired yet; a URL brief runs programmed Playwright exploration, otherwise the run is simulated.`,
    }),
  test: (p) =>
    commandExists(p.command).pipe(
      Effect.map((found) => ({
        ok: found,
        installed: found,
        detail: found
          ? `Command "${p.command}" found on this machine. Execution wiring is next.`
          : `Command "${p.command}" not found on this machine.`,
      })),
    ),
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
