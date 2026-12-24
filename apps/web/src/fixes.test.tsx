import type { Provider, Session, Settings } from "@fharentic/shared/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { Composer, StepRow } from "./components/shared";
import { ErrorProvider } from "./errors";
import { useSession } from "./hooks";
import { Palette } from "./views/Palette";
import { EvidencePanel, FindingDetail, TestCaseDetail } from "./views/pane";
import { RunsView } from "./views/RunsView";
import { SessionDetail } from "./views/SessionDetail";
import { SessionsView } from "./views/SessionsView";
import { ProviderEdit, SettingsView } from "./views/SettingsView";

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: "s1",
    title: "Checkout sweep",
    prompt: "p",
    platform: "Web",
    mode: "Explore",
    status: "completed",
    simulated: true,
    providerName: "Simulated",
    model: "sim",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    durationSec: 10,
    charter: "",
    notes: "",
    script: "",
    steps: [],
    testCases: [],
    findings: [],
    messages: [],
    summary: "",
    ...overrides,
  };
}

const settings: Settings = { name: "Aldi", email: "", workspace: "faray", role: "QA" };

function jsonResponse(payload: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as Response;
}

const wrapper = ({ children }: { children: ReactNode }) => {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <ErrorProvider>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </ErrorProvider>
  );
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("M8: action errors are visible and clear on success", () => {
  it("failed checklist save shows a banner, rolls back, then clears after a successful save", async () => {
    let putCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/api/sessions")) return jsonResponse([]);
        if (url.endsWith("/api/settings")) return jsonResponse(settings);
        if (url.endsWith("/api/checklist")) {
          if (init?.method === "PUT") {
            putCount++;
            if (putCount === 1) return jsonResponse({ error: "db locked" }, false, 500);
            return jsonResponse(JSON.parse(init.body as string));
          }
          return jsonResponse({});
        }
        return jsonResponse({});
      }),
    );

    render(<App />);
    // Workspace switcher is a real control, not a dead disabled row.
    const switcher = await screen.findByLabelText(/Workspace switcher/);
    expect((switcher as HTMLButtonElement).disabled).toBe(false);

    const button = await screen.findByRole("button", { name: "Mark Name your workspace" });
    fireEvent.click(button);

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Could not save the checklist");
    expect(alert.textContent).toContain("db locked");
    // Optimistic toggle rolled back: the UI no longer pretends it saved.
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("false"));

    fireEvent.click(button);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("workspace switcher", () => {
  it("says no workspace exists yet and offers to create one", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/sessions")) return jsonResponse([]);
        if (url.endsWith("/api/settings")) return jsonResponse({ ...settings, workspace: "" });
        return jsonResponse({});
      }),
    );

    render(<App />);
    const switcher = await screen.findByLabelText(/Workspace switcher/);
    await waitFor(() => expect(switcher.textContent).toContain("No workspace"));
    fireEvent.click(switcher);

    expect(await screen.findByText("No workspace created yet.")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Create new workspace/ })).toBeTruthy();
  });

  it("lists workspaces and switches the active one through the API", async () => {
    const calls: { url: string; method: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, method: init?.method ?? "GET" });
        if (url.endsWith("/api/sessions")) return jsonResponse([]);
        if (url.endsWith("/api/settings"))
          return jsonResponse({ ...settings, workspaces: ["faray", "beta"] });
        if (url.endsWith("/api/workspaces/active"))
          return jsonResponse({ workspaces: ["faray", "beta"], current: "beta" });
        return jsonResponse({});
      }),
    );

    render(<App />);
    const switcher = await screen.findByLabelText(/Workspace switcher/);
    await waitFor(() => expect(switcher.textContent).toContain("faray"));
    fireEvent.click(switcher);
    expect(await screen.findByRole("menuitemradio", { name: /faray/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitemradio", { name: /beta/ }));

    await waitFor(() =>
      expect(calls.some((c) => c.url === "/api/workspaces/active" && c.method === "PUT")).toBe(
        true,
      ),
    );
    await waitFor(() => expect(switcher.textContent).toContain("beta"));
  });
});

describe("session routes", () => {
  it("navigates to /sessions/:id from the session list", async () => {
    const session = makeSession();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/sessions")) return jsonResponse([session]);
        if (url.includes(`/api/sessions/${session.id}`)) return jsonResponse(session);
        if (url.endsWith("/api/settings")) return jsonResponse(settings);
        return jsonResponse({});
      }),
    );
    window.history.pushState(null, "", "/");
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Sessions" }));
    await waitFor(() => expect(window.location.pathname).toBe("/sessions"));

    const [sessionLink] = await screen.findAllByRole("button", { name: /Checkout sweep/ });
    fireEvent.click(sessionLink);
    await waitFor(() => expect(window.location.pathname).toBe(`/sessions/${session.id}`));

    window.history.pushState(null, "", "/");
  });
});

describe("M8: polling only while running, with abort + stale-response guard", () => {
  it("does not poll the session list when nothing is running", async () => {
    vi.useFakeTimers();
    let sessionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/sessions")) {
          sessionCalls++;
          return jsonResponse([]);
        }
        if (url.endsWith("/api/settings")) return jsonResponse(settings);
        return jsonResponse({});
      }),
    );
    render(<App />);
    await act(async () => {});
    expect(sessionCalls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(sessionCalls).toBe(1);
  });

  it("polls the list while a session runs and stops once it completes", async () => {
    vi.useFakeTimers();
    let sessionCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/sessions")) {
          sessionCalls++;
          return jsonResponse([
            makeSession({ status: sessionCalls === 1 ? "running" : "completed" }),
          ]);
        }
        if (url.endsWith("/api/settings")) return jsonResponse(settings);
        return jsonResponse({});
      }),
    );
    render(<App />);
    await act(async () => {});
    expect(sessionCalls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2500);
    });
    expect(sessionCalls).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15000);
    });
    expect(sessionCalls).toBe(2);
  });

  it("polls session detail only while running", async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls++;
        return jsonResponse(makeSession({ status: calls === 1 ? "running" : "completed" }));
      }),
    );
    const { result } = renderHook(() => useSession("s1"), { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.session?.status).toBe("running");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toBe(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(calls).toBe(2);
  });

  it("aborts the previous request and ignores its stale response", async () => {
    const pending: { signal?: AbortSignal; resolve: (r: Response) => void }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((resolve) => {
            pending.push({ signal: init?.signal ?? undefined, resolve });
          }),
      ),
    );
    const { result } = renderHook(() => useSession("s1"), { wrapper });
    expect(pending).toHaveLength(1);

    let reload: Promise<void> = Promise.resolve();
    await act(async () => {
      reload = result.current.load();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(pending).toHaveLength(2);
    expect(pending[0].signal?.aborted).toBe(true);

    // Newer response lands first, stale one after: stale must not overwrite.
    await act(async () => {
      pending[1].resolve(jsonResponse(makeSession({ title: "Newer" })));
      await reload;
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(result.current.session?.title).toBe("Newer");
    await act(async () => {
      pending[0].resolve(jsonResponse(makeSession({ title: "Stale" })));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(result.current.session?.title).toBe("Newer");
  });

  it("aborts the in-flight request on unmount", () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }),
    );
    const { unmount } = renderHook(() => useSession("s1"), { wrapper });
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});

describe("M8: forms sync with the server without clobbering typing", () => {
  it("Settings form adopts server changes while untouched, preserves dirty edits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ providers: [], activeProviderId: "" })),
    );
    const { rerender } = render(
      <ErrorProvider>
        <SettingsView settings={settings} onSaved={() => {}} />
      </ErrorProvider>,
    );
    const name = screen.getByDisplayValue("Aldi") as HTMLInputElement;
    expect(name.value).toBe("Aldi");

    rerender(
      <ErrorProvider>
        <SettingsView settings={{ ...settings, name: "From server" }} onSaved={() => {}} />
      </ErrorProvider>,
    );
    expect(name.value).toBe("From server");

    fireEvent.change(name, { target: { value: "Typed by user" } });
    rerender(
      <ErrorProvider>
        <SettingsView settings={{ ...settings, name: "Server again" }} onSaved={() => {}} />
      </ErrorProvider>,
    );
    expect(name.value).toBe("Typed by user");
  });

  it("ProviderEdit syncs the same way, keyed per provider", () => {
    const provider: Provider = {
      id: "p1",
      kind: "custom",
      name: "Custom",
      baseUrl: "https://example.test/v1",
      model: "m1",
      command: "",
      apiKeySet: true,
      installed: null,
      builtin: false,
    };
    const { rerender } = render(
      <ErrorProvider>
        <ProviderEdit p={provider} reload={async () => {}} />
      </ErrorProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const model = screen.getByLabelText("Model") as HTMLInputElement;
    expect(model.value).toBe("m1");

    rerender(
      <ErrorProvider>
        <ProviderEdit p={{ ...provider, model: "m2" }} reload={async () => {}} />
      </ErrorProvider>,
    );
    expect(model.value).toBe("m2");

    fireEvent.change(model, { target: { value: "typed" } });
    rerender(
      <ErrorProvider>
        <ProviderEdit p={{ ...provider, model: "m3" }} reload={async () => {}} />
      </ErrorProvider>,
    );
    expect(model.value).toBe("typed");
  });
});

describe("L7: keyboard access and honest dead controls", () => {
  it("tablist: roving tabIndex, arrow/Home/End keys move selection and focus", () => {
    render(
      <ErrorProvider>
        <SessionsView go={() => {}} sessions={[]} />
      </ErrorProvider>,
    );
    const all = screen.getByRole("tab", { name: /All/ });
    const running = screen.getByRole("tab", { name: /Running/ });
    const failed = screen.getByRole("tab", { name: /Failed/ });
    expect(all.getAttribute("aria-selected")).toBe("true");
    expect(all.tabIndex).toBe(0);
    expect(running.tabIndex).toBe(-1);

    all.focus();
    fireEvent.keyDown(all, { key: "ArrowRight" });
    expect(running.getAttribute("aria-selected")).toBe("true");
    expect(running.tabIndex).toBe(0);
    expect(all.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(running);

    fireEvent.keyDown(running, { key: "End" });
    expect(failed.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(failed);

    fireEvent.keyDown(failed, { key: "ArrowRight" }); // wraps to first
    expect(all.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(all, { key: "ArrowLeft" }); // wraps to last
    expect(failed.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(failed, { key: "Home" });
    expect(all.getAttribute("aria-selected")).toBe("true");
  });

  it("Runs rows open via a real focusable button (keyboard path)", () => {
    const go = vi.fn();
    render(
      <ErrorProvider>
        <RunsView go={go} sessions={[makeSession()]} />
      </ErrorProvider>,
    );
    const button = screen.getByRole("button", { name: "Open run Checkout sweep" });
    button.focus();
    expect(document.activeElement).toBe(button);
    // Enter/Space on a native button fires click in the browser.
    fireEvent.click(button);
    expect(go).toHaveBeenCalledWith("session", "s1");
  });

  it("palette keys stay unique when session titles collide", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const go = vi.fn();
    render(
      <Palette
        close={() => {}}
        go={go}
        sessions={[
          makeSession({ id: "a", title: "Same title" }),
          makeSession({ id: "b", title: "Same title" }),
        ]}
      />,
    );
    const items = screen.getAllByRole("button", { name: /Same title/ });
    expect(items).toHaveLength(2);
    fireEvent.click(items[1]);
    expect(go).toHaveBeenCalledWith("session", "b");
    expect(errorSpy.mock.calls.flat().join(" ")).not.toContain("same key");
  });

  it("tooling step row shows the action and expands to target/value/result", () => {
    render(
      <StepRow
        step={{
          id: "st1",
          label: "Type into Email",
          action: "Type into Email",
          tool: "type",
          target: "input[name=email]",
          value: "a•••@example.com",
          result: "Email field filled",
          detail: "",
          status: "done",
          at: new Date().toISOString(),
        }}
      />,
    );
    const row = screen.getByRole("button", { name: "Type into Email (done)" });
    expect(row.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("input[name=email]")).toBeNull();
    fireEvent.click(row);
    expect(row.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("input[name=email]")).toBeTruthy();
    expect(screen.getByText("a•••@example.com")).toBeTruthy();
    expect(screen.getByText(/Email field filled/)).toBeTruthy();
  });

  it("tooling step falls back to label and shows the screenshot placeholder", () => {
    render(
      <StepRow
        step={{
          id: "st2",
          label: "Capture the receipt",
          tool: "screenshot",
          detail: "Receipt page",
          status: "failed",
          at: null,
        }}
      />,
    );
    const row = screen.getByRole("button", { name: "Capture the receipt (failed)" });
    fireEvent.click(row);
    expect(screen.getByText("Receipt page")).toBeTruthy();
    expect(screen.getByText("No screenshot captured")).toBeTruthy();
  });

  it("shows the captured screenshot as an image when the server has it", () => {
    render(
      <StepRow
        step={{
          id: "st3",
          label: "Take a screenshot",
          tool: "screenshot",
          detail: "",
          status: "done",
          at: null,
          result: "Screenshot captured locally (27657 bytes, screenshots/s1.png).",
        }}
        screenshotUrl="/api/sessions/s1/screenshot"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Take a screenshot (done)" }));
    const img = screen.getByRole("img", { name: "Screenshot captured during the run" });
    expect(img.getAttribute("src")).toBe("/api/sessions/s1/screenshot");
    expect(screen.queryByText("No screenshot captured")).toBeNull();
  });

  it("shows a per-step evidence screenshot on ordinary steps too", () => {
    render(
      <StepRow
        step={{
          id: "st4",
          label: "Click Login",
          tool: "click",
          detail: "",
          status: "done",
          at: null,
          result: "Clicked; now at https://example.test/inventory.html (target at 814,302).",
        }}
        screenshotUrl="/api/sessions/s1/screenshot?step=st4"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Click Login (done)" }));
    const img = screen.getByRole("img", { name: "Screenshot captured during the run" });
    expect(img.getAttribute("src")).toBe("/api/sessions/s1/screenshot?step=st4");
  });

  it("pane detail tab opens from a test case, closes, and prev/next moves", async () => {
    const session = makeSession({
      testCases: [
        { id: "tc1", title: "Login works", status: "pass", note: "", linkedFindingIds: [] },
        {
          id: "tc2",
          title: "Voucher applies once",
          status: "fail",
          note: "",
          linkedFindingIds: ["f1"],
        },
      ] as Session["testCases"],
      findings: [
        {
          id: "f1",
          title: "Voucher applies twice",
          severity: "high",
          area: "checkout",
          description: "Discount doubled",
          repro: "1. Add voucher\n2. Add it again",
          expected: "Applied once",
          actual: "Applied twice",
          evidence: "",
          status: "open",
        },
      ],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(session)),
    );
    render(<SessionDetail id="s1" go={() => {}} refresh={async () => {}} />, { wrapper });
    // The report pane divider is keyboard-resizable.
    const resizer = await screen.findByRole("separator", { name: "Resize panel" });
    const before = Number(resizer.getAttribute("aria-valuenow"));
    fireEvent.keyDown(resizer, { key: "ArrowLeft" });
    expect(Number(resizer.getAttribute("aria-valuenow"))).toBe(before - 24);
    fireEvent.keyDown(resizer, { key: "ArrowRight" });
    expect(Number(resizer.getAttribute("aria-valuenow"))).toBe(before);
    fireEvent.click(await screen.findByRole("tab", { name: /Test cases/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Login works" }));
    expect(await screen.findByRole("button", { name: "Close Test case tab" })).toBeTruthy();
    expect(screen.getByText("1 of 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("2 of 2")).toBeTruthy();
    // Linked finding opens its detail.
    fireEvent.click(screen.getByRole("button", { name: /Voucher applies twice/ }));
    expect(await screen.findByRole("button", { name: "Close Finding tab" })).toBeTruthy();
    expect(screen.getByText("Severity: high")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close Finding tab" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Close Finding tab" })).toBeNull(),
    );
  });

  it("deletes a session only after confirmation and returns to the list", async () => {
    const session = makeSession();
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return jsonResponse(session);
      }),
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const go = vi.fn();
    const refresh = vi.fn(async () => {});
    render(<SessionDetail id="s1" go={go} refresh={refresh} />, { wrapper });

    const button = await screen.findByRole("button", { name: "Delete session" });
    fireEvent.click(button);
    expect(calls.some((c) => c.init?.method === "DELETE")).toBe(false);
    expect(go).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(button);
    await waitFor(() =>
      expect(
        calls.some((c) => c.url === "/api/sessions/s1" && c.init?.method === "DELETE"),
      ).toBe(true),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(go).toHaveBeenCalledWith("sessions");
  });

  it("re-runs with credentials and never keeps the password in the form", async () => {
    const session = makeSession({ targetUrl: "https://example.test/", runMode: "real" });
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        return jsonResponse(session);
      }),
    );
    render(<SessionDetail id="s1" go={() => {}} refresh={async () => {}} />, { wrapper });

    fireEvent.click(await screen.findByRole("button", { name: /Use test credentials/ }));
    fireEvent.change(screen.getByLabelText("Test username"), {
      target: { value: "standard_user" },
    });
    fireEvent.change(screen.getByLabelText("Test password"), {
      target: { value: "secret_sauce" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Re-run with credentials" }));

    await waitFor(() => {
      const post = calls.find(
        (c) => c.url === "/api/sessions/s1/credentials" && c.init?.method === "POST",
      );
      expect(post).toBeTruthy();
      expect(JSON.parse(post?.init?.body as string)).toEqual({
        username: "standard_user",
        password: "secret_sauce",
      });
    });
    await waitFor(() => expect(screen.queryByLabelText("Test password")).toBeNull());
  });

  it("finding detail copies the fix prompt and reports status changes", async () => {
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const onStatusChange = vi.fn();
    const session = makeSession();
    render(
      <ErrorProvider>
        <FindingDetail
          session={session}
          steps={[]}
          finding={{
            id: "f1",
            title: "Voucher applies twice",
            severity: "high",
            area: "checkout",
            description: "Discount doubled",
            repro: "Add voucher twice",
            expected: "Applied once",
            actual: "Applied twice",
            evidence: "",
            status: "open",
          }}
          index={0}
          total={1}
          onStatusChange={onStatusChange}
        />
      </ErrorProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Copy fix prompt/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toContain("# Fix: Voucher applies twice");
    expect(writeText.mock.calls[0][0]).toContain("Expected: Applied once");
    fireEvent.change(screen.getByLabelText("Finding status"), { target: { value: "quarantined" } });
    expect(onStatusChange).toHaveBeenCalledWith("quarantined");
  });

  it("test case detail shows linked findings and honest empty state", () => {
    const session = makeSession();
    const onOpenFinding = vi.fn();
    const { rerender } = render(
      <TestCaseDetail
        session={session}
        steps={[]}
        testCase={{
          id: "tc1",
          title: "Voucher",
          status: "fail",
          note: "",
          linkedFindingIds: ["f1"],
        }}
        findings={[
          {
            id: "f1",
            title: "Voucher applies twice",
            severity: "high",
            area: "checkout",
            description: "",
            repro: "",
            expected: "Once",
            actual: "Twice",
            evidence: "",
            status: "open",
          },
        ]}
        index={0}
        total={1}
        onOpenFinding={onOpenFinding}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Voucher applies twice/ }));
    expect(onOpenFinding).toHaveBeenCalledWith("f1");
    rerender(
      <TestCaseDetail
        session={session}
        steps={[]}
        testCase={{ id: "tc1", title: "Voucher", status: "pass", note: "" }}
        findings={[]}
        index={0}
        total={1}
        onOpenFinding={onOpenFinding}
      />,
    );
    expect(screen.getByText("No findings linked to this test case.")).toBeTruthy();
  });

  it("evidence player seeks from markers and log, console/network tabs show data", () => {
    const play = vi.fn(async () => {});
    Object.defineProperty(window.HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: play,
    });
    const session = {
      ...makeSession({ durationSec: 20 }),
      runMode: "real" as const,
      targetUrl: "https://example.test/login",
      video: { url: "/api/video.webm", durationSec: 20 },
      consoleLogs: [
        { id: "c1", at: new Date().toISOString(), level: "error", text: "boom", offsetMs: 4000 },
      ],
      networkLogs: [
        {
          id: "n1",
          at: new Date().toISOString(),
          method: "POST",
          url: "https://example.test/api/login",
          status: 401,
          durationMs: 120,
          offsetMs: 6000,
        },
      ],
    };
    const steps = [
      {
        id: "s1",
        label: "Open login",
        action: "Open login",
        tool: "navigate" as const,
        detail: "",
        status: "done" as const,
        at: new Date().toISOString(),
        offsetMs: 0,
      },
      {
        id: "s2",
        label: "Click Sign In",
        action: "Click Sign In",
        tool: "click" as const,
        detail: "",
        status: "failed" as const,
        at: new Date().toISOString(),
        offsetMs: 8000,
        problem: true,
      },
    ];
    const { container } = render(<EvidencePanel session={session} steps={steps} />);
    const video = container.querySelector("video") as HTMLVideoElement;
    expect(video).toBeTruthy();
    expect(screen.getByText("https://example.test/login")).toBeTruthy();
    expect(screen.getByText("Real browser run")).toBeTruthy();
    // Problem marker seeks to 8s.
    fireEvent.click(screen.getByRole("button", { name: "Problem: Click Sign In" }));
    expect(video.currentTime).toBe(8);
    // Activity expand -> jump to this moment.
    fireEvent.click(screen.getByRole("button", { name: "Details for Click Sign In" }));
    fireEvent.click(screen.getByRole("button", { name: "Jump to this moment" }));
    expect(video.currentTime).toBe(8);
    // Console + network tabs with counts.
    fireEvent.click(screen.getByRole("tab", { name: /Console/ }));
    expect(screen.getByText("boom")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Network/ }));
    expect(screen.getByText("https://example.test/api/login")).toBeTruthy();
    expect(screen.getByText("401")).toBeTruthy();
  });

  it("evidence panel is honest when there is no recording", () => {
    render(<EvidencePanel session={makeSession()} steps={[]} />);
    expect(screen.getByText(/No recording — simulated run/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Console/ }));
    expect(screen.getByText(/No console logs/)).toBeTruthy();
  });

  it("attach/mic are disabled and labelled not available", () => {
    render(<Composer value="" setValue={() => {}} onSend={() => {}} placeholder="x" />);
    expect(
      (screen.getByLabelText("Attach file — not available") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByLabelText("Voice input — not available") as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
