import { execFile } from "node:child_process";
import { access, constants } from "node:fs";
import type { Step } from "@fharentic/shared/types";
import { Context, Effect, Layer } from "effect";
import { type StoredProvider, step } from "./domain.js";

/**
 * LLM providers as Effect services, one layer per provider.
 *
 * v1 honesty: only step *planning* can call a real custom OpenAI-compatible
 * endpoint. Run execution is still simulated for every provider, and CLI
 * providers (OpenCode / Codex / Claude) only report whether their command
 * exists on this machine — no CLI execution is wired or claimed.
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
 * Bare name: look it up on PATH. Absolute path: check it is executable
 * (locally installed CLIs, e.g. OpenCode under ~/workspace/tools, are not
 * on PATH). Anything else is rejected.
 */
export const commandExists = (command: string): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    if (/^[\w.-]+$/.test(command)) {
      execFile("which", [command], { timeout: 3000 }, (err) => resume(Effect.succeed(!err)));
    } else if (/^\/[\w./-]+$/.test(command)) {
      access(command, constants.X_OK, (err) => resume(Effect.succeed(!err)));
    } else {
      resume(Effect.succeed(false));
    }
  });

const simulated: LlmProvider = {
  plan: () => Effect.succeed({ steps: null, planNote: "" }),
  test: () => Effect.succeed({ ok: true, detail: "Built-in simulated provider is ready." }),
};

const planWithCustomProvider = (p: StoredProvider, prompt: string): Effect.Effect<Step[], Error> =>
  Effect.tryPromise({
    try: async () => {
      const base = p.baseUrl.replace(/\/+$/, "");
      const res = await fetch(`${base}/chat/completions`, {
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
                'You plan QA exploratory testing. Reply ONLY with a JSON array of 5-7 objects {"label": string, "detail": string}.',
            },
            { role: "user", content: prompt },
          ],
          temperature: 0.3,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = data.choices?.[0]?.message?.content ?? "";
      const match = text.match(/\[[\s\S]*\]/);
      if (!match) throw new Error("provider returned no step list");
      const parsed = JSON.parse(match[0]) as { label: string; detail: string }[];
      if (!Array.isArray(parsed) || !parsed.length)
        throw new Error("provider returned an empty plan");
      return parsed.slice(0, 10).map((x) => step(String(x.label), String(x.detail ?? "")));
    },
    catch: (e) => (e instanceof Error ? e : new Error(String(e))),
  });

const custom: LlmProvider = {
  plan: (provider, prompt) =>
    provider.apiKey
      ? planWithCustomProvider(provider, prompt).pipe(
          Effect.map((steps) => ({
            steps,
            planNote: `Steps planned by ${provider.name} (${provider.model}). Execution is still simulated in v1.`,
          })),
          Effect.catch((e) =>
            Effect.succeed({
              steps: null,
              planNote: `Provider planning failed (${e.message}); fell back to the simulated plan.`,
            }),
          ),
        )
      : Effect.succeed({ steps: null, planNote: "" }),
  test: (p) =>
    Effect.tryPromise({
      try: async () => {
        const base = p.baseUrl.replace(/\/+$/, "");
        const r = await fetch(`${base}/models`, {
          headers: p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {},
          signal: AbortSignal.timeout(8000),
        });
        return {
          ok: r.ok,
          detail: r.ok
            ? `Reached ${base}/models (HTTP ${r.status}).`
            : `${base}/models answered HTTP ${r.status}.`,
        };
      },
      catch: (e) => (e instanceof Error ? e : new Error(String(e))),
    }).pipe(
      Effect.catch((e) =>
        Effect.succeed({
          ok: false,
          detail: `Could not reach ${p.baseUrl}: ${e.message}`,
        }),
      ),
    ),
};

/** CLI provider: detection only in v1, execution is not wired. */
const cli = (): LlmProvider => ({
  plan: (provider) =>
    Effect.succeed({
      steps: null,
      planNote: `${provider.name} CLI execution is not wired yet; this run is simulated.`,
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
