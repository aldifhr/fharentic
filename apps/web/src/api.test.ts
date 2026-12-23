import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

describe("api client", () => {
  afterEach(() => vi.restoreAllMocks());

  function stubFetch() {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return {
          ok: true,
          json: async () => (url.includes("/models") ? { models: [] } : {}),
          text: async () => "{}",
        } as Response;
      }),
    );
    return calls;
  }

  it("encodeURIComponent's every id interpolated into a path", async () => {
    const calls = stubFetch();
    await api.session("a/b c#d");
    await api.deleteSession("s/1");
    await api.deleteRule("x/y?z");
    await api.setTestCase("s/1", "tc 2", "pass");
    await api.updateProvider("p/1", { model: "m" });
    await api.providerModels("p/1");
    expect(calls.map((c) => c.url)).toEqual([
      "/api/sessions/a%2Fb%20c%23d",
      "/api/sessions/s%2F1",
      "/api/rules/x%2Fy%3Fz",
      "/api/sessions/s%2F1/test-cases/tc%202",
      "/api/providers/p%2F1",
      "/api/providers/p%2F1/models",
    ]);
    expect(api.reportUrl("a/b")).toBe("/api/sessions/a%2Fb/report.md");
  });

  it("sends content-type application/json on every request, DELETE included", async () => {
    const calls = stubFetch();
    await api.deleteProvider("p1");
    await api.testProvider("p1");
    await api.sessions();
    for (const call of calls) {
      expect(((call.init?.headers ?? {}) as Record<string, string>)["content-type"]).toBe(
        "application/json",
      );
    }
    expect(calls[0].init?.method).toBe("DELETE");
  });

  it("passes an AbortSignal through for polling", async () => {
    const calls = stubFetch();
    const ctrl = new AbortController();
    await api.sessions(ctrl.signal);
    await api.session("s1", ctrl.signal);
    expect(calls[0].init?.signal).toBe(ctrl.signal);
    expect(calls[1].init?.signal).toBe(ctrl.signal);
  });
});
