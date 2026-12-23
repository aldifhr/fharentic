import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBanner, ErrorProvider } from "./errors";
import {
  normalizeAnalytics,
  normalizeClassification,
  normalizeFeatures,
  normalizePrRun,
  normalizeSelection,
  normalizeTests,
  normalizeTriage,
  reproductionLabel,
} from "./features";
import { AnalyticsView } from "./views/AnalyticsView";
import { FeaturesView } from "./views/FeaturesView";
import { FindingTriage } from "./views/FindingTriage";
import { SchedulesView } from "./views/SchedulesView";
import { TestsView } from "./views/TestsView";

function jsonResponse(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as Response;
}

type Handler = (url: string, init?: RequestInit) => Response | undefined;

function QueryWrapper({ children }: { children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const renderView = (ui: ReactNode) => render(ui, { wrapper: QueryWrapper });

function stubFetch(handler: Handler) {
  const calls: { url: string; method: string; body?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      return handler(url, init) ?? jsonResponse({ error: "not found" }, false, 404);
    }),
  );
  return calls;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("feature payload normalization", () => {
  it("accepts array and wrapped shapes, folds status/classification variants", () => {
    expect(normalizeFeatures({ features: [{ name: "Mobile", status: "not_available" }] })).toEqual([
      expect.objectContaining({ area: "Mobile", status: "not-available" }),
    ]);
    expect(normalizeFeatures({ nope: true })).toBeNull();
    expect(normalizeTests([{ id: "t1", labels: ["smoke"], quarantine: true }])[0]).toMatchObject({
      id: "t1",
      labels: ["smoke"],
      quarantined: true,
    });
    expect(normalizeClassification("application_bug")).toBe("application");
    expect(normalizeClassification("Test Authorship")).toBe("test-authorship");
    expect(normalizeClassification("infra flake")).toBe("infrastructure");
    expect(reproductionLabel({ reproduction: { status: "reproduced", detail: "2/2" } })).toBe(
      "reproduced — 2/2",
    );
    expect(reproductionLabel({})).toBe("Not recorded yet");
  });

  it("selection fallback, analytics counts, triage proposals, PR summary", () => {
    expect(
      normalizeSelection({
        selected: [{ testId: "a", reasons: ["changed checkout"] }],
        fallback: "full",
      }),
    ).toEqual({
      selected: [{ id: "a", reason: "changed checkout" }],
      changedFiles: [],
      skipped: [],
      fallbackFull: true,
      note: "",
    });
    // All-zero analytics from a live endpoint is real data, not "unavailable".
    expect(
      normalizeAnalytics({
        suiteRuns: 0,
        testResults: 0,
        passed: 0,
        failed: 0,
        blocked: 0,
        skipped: 0,
        passRate: null,
        flakyTests: [],
        findings: { total: 0, open: 0, quarantined: 0, resolved: 0 },
        sessions: { total: 0, completed: 0, failed: 0, running: 0 },
      }),
    ).toMatchObject({ totalRuns: 0, passed: 0, flakyTests: [] });
    expect(
      normalizeAnalytics({ byStatus: { pass: 3, fail: 1, blocked: 1 }, avgDurationMs: 2500 }),
    ).toMatchObject({
      totalRuns: 5,
      passed: 3,
      avgDurationSec: 2.5,
    });
    expect(normalizeAnalytics({})).toBeNull();
    expect(
      normalizeTriage({ proposals: [{ path: "tests/a.yaml", diff: "-x\n+y", content: "y" }] })[0],
    ).toMatchObject({ path: "tests/a.yaml", content: "y" });
    const pr = normalizePrRun(
      { results: [{ id: "a", name: "Checkout", status: "pass" }] },
      "https://github.com/o/r/pull/1",
      "https://preview.example.com",
    );
    expect(pr.summary).toContain("1 passed");
    expect(pr.summary).toContain("Not posted automatically");
  });
});

describe("Tests view", () => {
  it("lists labels, runs selected, toggles quarantine, shows last run exports", async () => {
    const calls = stubFetch((url, init) => {
      if (url.endsWith("/api/tests") && init?.method !== "POST")
        return jsonResponse({
          tests: [
            {
              id: "checkout",
              name: "Checkout flow",
              path: "tests/checkout.yaml",
              description: "Cart to receipt",
              url: "https://shop.example.com",
              labels: ["smoke", "payments"],
              quarantined: false,
            },
            {
              id: "auth",
              name: "Auth login",
              path: "tests/auth.yaml",
              labels: [],
              quarantined: true,
            },
          ],
          modules: [{ id: "login", path: "modules/login.module.yaml", description: "Sign in" }],
          errors: [{ path: "tests/broken.yaml", error: "invalid YAML" }],
        });
      if (url.endsWith("/api/test-runs"))
        return jsonResponse([
          {
            id: "run-1",
            status: "completed",
            passed: 1,
            failed: 1,
            blocked: 0,
            results: [{ testId: "checkout", name: "Checkout flow", status: "pass" }],
          },
        ]);
      if (url.endsWith("/api/tests/run"))
        return jsonResponse({
          id: "run-2",
          status: "completed",
          passed: 1,
          failed: 0,
          blocked: 0,
          results: [],
        });
      if (url.includes("/quarantine")) return jsonResponse({ ok: true });
      return undefined;
    });

    renderView(
      <ErrorProvider>
        <TestsView />
      </ErrorProvider>,
    );
    expect((await screen.findAllByText("Checkout flow")).length).toBeGreaterThan(0);
    expect(screen.getByText("payments")).toBeTruthy();
    expect(screen.getByText("Cart to receipt")).toBeTruthy();
    expect(screen.getByText("modules/login.module.yaml")).toBeTruthy();
    expect(screen.getByText("invalid YAML")).toBeTruthy();
    expect(screen.getByText("1 passed · 1 failed · 0 blocked")).toBeTruthy();
    expect(screen.getByRole("link", { name: /JUnit/ }).getAttribute("href")).toBe(
      "/api/test-runs/run-1/junit",
    );

    fireEvent.click(screen.getByLabelText("Select test Checkout flow"));
    fireEvent.click(screen.getByRole("button", { name: "Run 1 selected" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/api/tests/run"))).toBe(true));
    expect(JSON.parse(calls.find((c) => c.url.endsWith("/api/tests/run"))?.body ?? "{}")).toEqual({
      ids: ["checkout"],
    });

    fireEvent.click(screen.getByRole("switch", { name: "Quarantine Checkout flow" }));
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.endsWith("/api/tests/checkout/quarantine") && c.method === "PUT"),
      ).toBe(true),
    );
  });

  it("selection panel is a dry run with reasons and full-suite fallback", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/api/tests")) return jsonResponse([]);
      if (url.endsWith("/api/test-runs")) return jsonResponse([]);
      if (url.endsWith("/api/test-selection"))
        return jsonResponse({
          changedFiles: ["src/checkout.ts"],
          selected: [{ id: "checkout", reason: "src/checkout.ts changed" }],
          skipped: ["auth"],
          fallbackFull: true,
          note: "Shared module touched",
        });
      return undefined;
    });
    renderView(
      <ErrorProvider>
        <TestsView />
      </ErrorProvider>,
    );
    fireEvent.change(await screen.findByLabelText(/Repo path/), { target: { value: "/repo" } });
    fireEvent.click(screen.getByRole("button", { name: /Select tests \(dry run\)/ }));
    expect(await screen.findByText("Fallback: run the full suite")).toBeTruthy();
    expect(screen.getByText("src/checkout.ts changed")).toBeTruthy();
    expect(screen.getByText("Changed: src/checkout.ts")).toBeTruthy();
    expect(screen.getByText("Skipped: auth")).toBeTruthy();
    expect(
      JSON.parse(calls.find((c) => c.url.endsWith("/api/test-selection"))?.body ?? "{}"),
    ).toEqual({ repoPath: "/repo", dryRun: true });
  });

  it("PR panel plans, runs, and offers a copy-paste summary without posting", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/api/tests")) return jsonResponse([]);
      if (url.endsWith("/api/test-runs")) return jsonResponse([]);
      if (url.endsWith("/api/pr-plan"))
        return jsonResponse({
          changedFiles: ["src/checkout.ts"],
          diffAvailable: true,
          cases: [{ kind: "happy", title: "Checkout on preview", steps: ["Open preview", "Pay"] }],
          selectedTests: [{ testId: "checkout", reasons: ["checkout changed"] }],
          note: "Read-only plan. Nothing is posted to the PR.",
        });
      if (url.endsWith("/api/pr-run"))
        return jsonResponse({ results: [{ id: "a", name: "Checkout", status: "pass" }] });
      return undefined;
    });
    renderView(
      <ErrorProvider>
        <TestsView />
      </ErrorProvider>,
    );
    fireEvent.change(await screen.findByLabelText("PR URL"), {
      target: { value: "https://github.com/o/r/pull/9" },
    });
    fireEvent.change(screen.getByLabelText("Preview URL"), {
      target: { value: "https://preview.example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Plan checks" }));
    expect(await screen.findByText("[happy] Checkout on preview")).toBeTruthy();
    expect(screen.getByText("· Pay")).toBeTruthy();
    expect(screen.getByText("src/checkout.ts")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run on preview" }));
    expect(await screen.findByText(/Fharentic PR test summary/)).toBeTruthy();
    expect(screen.getByText(/does not post to the PR/)).toBeTruthy();
    expect(calls.filter((c) => c.method === "POST").map((c) => c.url)).toEqual([
      "/api/pr-plan",
      "/api/pr-run",
    ]);
  });

  it("shows an honest empty state plus banner when the endpoint is not ready", async () => {
    stubFetch(() => undefined); // everything 404
    renderView(
      <ErrorProvider>
        <ErrorBanner />
        <TestsView />
      </ErrorProvider>,
    );
    expect(await screen.findByText("Saved tests not available yet")).toBeTruthy();
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
  });
});

describe("Schedules + Analytics + Feature map", () => {
  it("adds and deletes a schedule", async () => {
    let schedules = [{ id: "s1", name: "Nightly", intervalMinutes: 1440, testIds: ["checkout"] }];
    const calls = stubFetch((url, init) => {
      if (url.endsWith("/api/schedules") && init?.method === "POST") {
        schedules = [
          ...schedules,
          { id: "s2", name: "Hourly smoke", intervalMinutes: 60, testIds: [] },
        ];
        return jsonResponse({ id: "s2" });
      }
      if (url.endsWith("/api/schedules")) return jsonResponse(schedules);
      if (url.includes("/api/schedules/") && init?.method === "DELETE") {
        schedules = schedules.filter((s) => !url.endsWith(s.id));
        return jsonResponse({ ok: true });
      }
      return undefined;
    });
    renderView(
      <ErrorProvider>
        <SchedulesView />
      </ErrorProvider>,
    );
    expect(await screen.findByText("Nightly")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Hourly smoke" } });
    fireEvent.click(screen.getByRole("button", { name: "Add schedule" }));
    expect(await screen.findByText("Hourly smoke")).toBeTruthy();
    expect(
      JSON.parse(
        calls.find((c) => c.url.endsWith("/api/schedules") && c.method === "POST")?.body ?? "{}",
      ),
    ).toMatchObject({ name: "Hourly smoke", intervalMinutes: 60, testIds: [] });

    fireEvent.click(screen.getByRole("button", { name: "Delete schedule Nightly" }));
    await waitFor(() => expect(screen.queryByText("Nightly")).toBeNull());
  });

  it("analytics shows counts and durations; 404 is honest", async () => {
    stubFetch((url) =>
      url.endsWith("/api/analytics")
        ? jsonResponse({
            suiteRuns: 12,
            passed: 9,
            failed: 2,
            blocked: 1,
            skipped: 3,
            passRate: 0.75,
            flakyTests: ["checkout"],
            findings: { total: 4, open: 2, quarantined: 1, resolved: 1 },
            sessions: { total: 6, completed: 5, failed: 1, running: 0 },
            avgDurationSec: 95,
          })
        : undefined,
    );
    const { unmount } = renderView(
      <ErrorProvider>
        <AnalyticsView />
      </ErrorProvider>,
    );
    expect(await screen.findByText("12")).toBeTruthy();
    expect(screen.getByText("1m 35s")).toBeTruthy();
    expect(screen.getByText(/75% of recorded results/)).toBeTruthy();
    expect(screen.getByText("3 skipped results")).toBeTruthy();
    expect(screen.getByText("checkout")).toBeTruthy();
    expect(screen.getByText(/4 total · 2 open/)).toBeTruthy();
    unmount();

    stubFetch(() => undefined);
    renderView(
      <ErrorProvider>
        <ErrorBanner />
        <AnalyticsView />
      </ErrorProvider>,
    );
    expect(await screen.findByText("Analytics not available yet")).toBeTruthy();
    expect(await screen.findByRole("alert")).toBeTruthy();
  });

  it("feature map falls back to the static honest map incl. not-available reasons", async () => {
    stubFetch(() => undefined);
    renderView(
      <ErrorProvider>
        <FeaturesView />
      </ErrorProvider>,
    );
    expect(await screen.findByText(/static feature map/)).toBeTruthy();
    expect(screen.getByText("Mobile testing")).toBeTruthy();
    expect(screen.getByText(/Native iOS\/Android Not available/)).toBeTruthy();
    expect(screen.getByText(/no GitHub App is installed/)).toBeTruthy();
    expect(screen.getByText(/no inbox is provisioned/)).toBeTruthy();
    expect(screen.getAllByText("Not available").length).toBeGreaterThanOrEqual(4);
  });

  it("feature map uses live status when the endpoint answers", async () => {
    stubFetch((url) =>
      url.endsWith("/api/features")
        ? jsonResponse([
            { id: "web", area: "Web testing", detail: "YAML + Chromium", status: "working" },
          ])
        : undefined,
    );
    renderView(
      <ErrorProvider>
        <FeaturesView />
      </ErrorProvider>,
    );
    expect(await screen.findByText("Working")).toBeTruthy();
    expect(screen.queryByText(/static feature map/)).toBeNull();
  });
});

describe("Finding triage", () => {
  it("classification, working-as-intended, and approval-gated triage apply", async () => {
    const calls = stubFetch((url) => {
      if (url.endsWith("/api/triage"))
        return jsonResponse({
          proposals: [
            {
              id: "p1",
              title: "Fix voucher selector",
              path: "tests/checkout.yaml",
              diff: "- click: Apply\n+ click: Apply voucher",
              content: "steps: []\n",
              explanation: "Label changed",
            },
          ],
        });
      return jsonResponse({ ok: true });
    });
    const reload = vi.fn(async () => {});
    renderView(
      <ErrorProvider>
        <FindingTriage
          sessionId="sess-1"
          reload={reload}
          finding={{
            id: "f1",
            title: "Voucher applies twice",
            severity: "high",
            area: "checkout",
            description: "d",
            repro: "r",
            expected: "e",
            actual: "a",
            evidence: "",
            status: "open",
            classification: "application",
            reproduction: "confirmed",
            category: "payments",
          }}
        />
      </ErrorProvider>,
    );
    expect(screen.getByText(/Reproduction: Confirmed/)).toBeTruthy();
    expect(screen.getByText(/Category: payments/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Finding classification"), {
      target: { value: "test-authorship" },
    });
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.endsWith("/api/findings/f1/classification") && c.method === "PUT"),
      ).toBe(true),
    );

    fireEvent.change(screen.getByLabelText(/Working-as-intended note/), {
      target: { value: "Promo stacking is intended" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Working as intended/ }));
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith("/api/findings/f1/working-as-intended"))).toBe(true),
    );
    expect(
      JSON.parse(
        calls.find((c) => c.url.endsWith("/api/findings/f1/working-as-intended"))?.body ?? "{}",
      ),
    ).toEqual({ note: "Promo stacking is intended" });

    fireEvent.click(screen.getByRole("button", { name: /Propose triage fix/ }));
    expect(await screen.findByText(/click: Apply voucher/)).toBeTruthy();
    const applyBtn = screen.getByRole("button", {
      name: /Approve & apply/,
    }) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I approve applying this change/));
    expect(applyBtn.disabled).toBe(false);
    fireEvent.click(applyBtn);
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/api/triage/apply"))).toBe(true));
    expect(
      JSON.parse(calls.find((c) => c.url.endsWith("/api/triage/apply"))?.body ?? "{}"),
    ).toEqual({
      path: "tests/checkout.yaml",
      content: "steps: []\n",
      approved: true,
    });
    expect(await screen.findByText(/Applied after your approval/)).toBeTruthy();
  });
});
