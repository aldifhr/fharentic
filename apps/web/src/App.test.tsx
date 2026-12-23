import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "./App";

/** Home view against a mocked API: welcome, checklist toggle round-trip. */
describe("App home", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders the checklist and persists a toggle via the API", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({
          url,
          method: init?.method ?? "GET",
          body: init?.body as string | undefined,
        });
        const payload = url.endsWith("/api/sessions")
          ? []
          : url.endsWith("/api/settings")
            ? { name: "Aldi", email: "", workspace: "faray", role: "QA Engineer" }
            : url.endsWith("/api/checklist")
              ? init?.method === "PUT"
                ? JSON.parse(init.body as string)
                : {}
              : {};
        return {
          ok: true,
          json: async () => payload,
          text: async () => JSON.stringify(payload),
        } as Response;
      }),
    );

    render(<App />);
    expect(await screen.findByText("Welcome, Aldi")).toBeTruthy();

    const button = await screen.findByRole("button", {
      name: "Mark Name your workspace",
    });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"));
    const put = calls.find((c) => c.url.endsWith("/api/checklist") && c.method === "PUT");
    expect(put).toBeTruthy();
    expect(JSON.parse(put?.body ?? "{}")).toEqual({ workspace: true });
  });

  it("routes the Settings menu to /settings and back", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const payload = url.endsWith("/api/sessions")
          ? []
          : url.endsWith("/api/settings")
            ? {
                name: "Aldi",
                email: "",
                workspace: "faray",
                role: "QA Engineer",
                workspaces: ["faray"],
              }
            : url.endsWith("/api/providers")
              ? { providers: [], activeProviderId: "" }
              : {};
        return {
          ok: true,
          json: async () => payload,
          text: async () => JSON.stringify(payload),
        } as Response;
      }),
    );
    window.history.pushState(null, "", "/");
    render(<App />);

    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await waitFor(() => expect(window.location.pathname).toBe("/settings"));
    expect(await screen.findByRole("heading", { name: "Profile" })).toBeTruthy();

    window.history.back();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });
});
