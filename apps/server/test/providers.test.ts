import { Effect, ManagedRuntime } from "effect";
import { describe, expect, it } from "vitest";
import type { StoredProvider } from "../src/domain.js";
import { ApiError } from "../src/errors.js";
import {
  commandExists,
  parseToolingStepList,
  ProviderRegistry,
  ProviderRegistryLive,
} from "../src/providers.js";
import { CreateSessionBody, checked, decodeBody, SessionSchema } from "../src/schemas.js";

const provider = (patch: Partial<StoredProvider>): StoredProvider => ({
  id: "x",
  kind: "simulated",
  name: "X",
  baseUrl: "",
  model: "",
  command: "",
  apiKeySet: false,
  installed: null,
  builtin: false,
  ...patch,
});

const run = <A, E>(effect: Effect.Effect<A, E, ProviderRegistry>) =>
  Effect.runPromise(Effect.provide(effect, ProviderRegistryLive));

describe("provider registry", () => {
  it("selects simulated, custom and per-CLI services", async () => {
    const runtime = ManagedRuntime.make(ProviderRegistryLive);
    try {
      const plans = await runtime.runPromise(
        Effect.gen(function* () {
          const registry = yield* ProviderRegistry;
          const simulated = yield* registry
            .forProvider(provider({ kind: "simulated" }))
            .plan(provider({ kind: "simulated" }), "checkout");
          const cli = yield* registry
            .forProvider(provider({ id: "opencode", kind: "cli", name: "OpenCode" }))
            .plan(provider({ id: "opencode", kind: "cli", name: "OpenCode" }), "checkout");
          const customNoKey = yield* registry
            .forProvider(provider({ kind: "custom" }))
            .plan(provider({ kind: "custom" }), "checkout");
          return { simulated, cli, customNoKey };
        }),
      );
      expect(plans.simulated).toEqual({ steps: null, planNote: "" });
      expect(plans.cli.steps).toBeNull();
      expect(plans.cli.planNote).toContain("fell back to the simulated plan");
      expect(plans.customNoKey).toEqual({ steps: null, planNote: "" });
    } finally {
      await runtime.dispose();
    }
  });

  it("custom planning to a private URL is SSRF-blocked and falls back honestly", async () => {
    const result = await run(
      Effect.gen(function* () {
        const registry = yield* ProviderRegistry;
        const p = provider({
          kind: "custom",
          name: "Local",
          baseUrl: "http://127.0.0.1:1/v1",
          model: "m",
          apiKey: "test-api-key",
        });
        return yield* registry.forProvider(p).plan(p, "login flow");
      }),
    );
    expect(result.steps).toBeNull();
    expect(result.planNote).toContain("fell back to the simulated plan");
  });
});

describe("parseToolingStepList", () => {
  it("prefers the human label when a planner puts the tool name in action", () => {
    const steps = parseToolingStepList(
      JSON.stringify([
        {
          label: "Type into Username",
          detail: "Enter the user name",
          action: "type",
          tool: "type",
          target: "#user-name",
          value: "standard_user",
        },
        {
          label: "Click Sign In",
          detail: "Submit",
          action: "Click Sign In",
          tool: "click",
          target: "#login-button",
        },
      ]),
    );
    expect(steps[0]?.label).toBe("Type into Username");
    expect(steps[0]?.tool).toBe("type");
    expect(steps[1]?.label).toBe("Click Sign In");
  });
});

describe("commandExists", () => {
  it("supports PATH names and absolute paths, rejects the rest", async () => {
    const results = await Effect.runPromise(
      Effect.all([
        commandExists("node"),
        commandExists("fharentic-no-such-command"),
        commandExists(process.execPath),
        commandExists("/nonexistent/tool"),
        commandExists("relative/path/tool"),
        commandExists("node; rm -rf /"),
        commandExists(""),
      ]),
    );
    expect(results).toEqual([true, false, true, false, false, false, false]);
  });
});

describe("schema error shape", () => {
  it("decode failures become typed ApiErrors with the v1 message", async () => {
    const error = await Effect.runPromise(
      Effect.flip(decodeBody(CreateSessionBody, { prompt: 42 }, "prompt is required")),
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error.status).toBe(400);
    expect(error.message).toBe("prompt is required");
  });

  it("response schema check rejects a drifted session shape", async () => {
    const error = await Effect.runPromise(
      Effect.flip(checked(SessionSchema, { id: "x" } as never)),
    );
    expect(error.status).toBe(500);
    expect(error.message).toBe("internal error");
  });
});
