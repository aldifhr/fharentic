import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { makeAppLive } from "../src/app.js";
import { parsePort } from "../src/config.js";
import { makeServeStatic } from "../src/http.js";
import {
  fetchProvider,
  isPrivateIp,
  ProviderUrlError,
  validateProviderBaseUrl,
} from "../src/provider-url.js";
import { commandExists } from "../src/providers.js";

/** Regression tests for AUDIT-2026-12-23 server findings (H1, M5-M7, M9, L2, L4, L5). */
const dir = mkdtempSync(join(tmpdir(), "fharentic-audit-"));
const { handler, dispose } = HttpRouter.toWebHandler(makeAppLive(join(dir, "audit.db")), {
  disableLogger: true,
});

interface CallOptions {
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  host?: string;
}
const call = async (method: string, path: string, options: CallOptions = {}) => {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...options.headers,
  };
  const body =
    options.rawBody ?? (options.body === undefined ? undefined : JSON.stringify(options.body));
  const res = await handler(
    new Request(`http://${options.host ?? "localhost"}${path}`, { method, headers, body }),
  );
  const text = await res.text();
  // biome-ignore lint/suspicious/noExplicitAny: test helper reads arbitrary API JSON shapes
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // markdown / plain text
  }
  return { status: res.status, json, text, headers: res.headers };
};

afterAll(async () => {
  await dispose();
  rmSync(dir, { recursive: true, force: true });
});

describe("H1 CSRF / DNS-rebinding guard", () => {
  it("rejects mutating simple requests without JSON content-type", async () => {
    const res = await call("POST", "/api/rules", {
      rawBody: JSON.stringify({ name: "csrf-rule" }),
      headers: { "content-type": "text/plain" },
    });
    expect(res.status).toBe(415);
    const rules = await call("GET", "/api/rules");
    expect(rules.json.some((r: { name: string }) => r.name === "csrf-rule")).toBe(false);
  });

  it("rejects cross-site Origin, allows loopback Origin on any port (vite dev)", async () => {
    const evil = await call("POST", "/api/rules", {
      body: { name: "evil-origin-rule" },
      headers: { origin: "https://evil.example" },
    });
    expect(evil.status).toBe(403);
    const vite = await call("POST", "/api/rules", {
      body: { name: "vite-origin-rule" },
      headers: { origin: "http://localhost:5173" },
    });
    expect(vite.status).toBe(201);
    expect(vite.json.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  it("rejects non-loopback Host on reads and writes", async () => {
    expect((await call("GET", "/api/sessions", { host: "evil.example" })).status).toBe(403);
    expect(
      (await call("POST", "/api/rules", { body: { name: "x" }, host: "evil.example" })).status,
    ).toBe(403);
    expect((await call("GET", "/api/sessions", { host: "127.0.0.1:8787" })).status).toBe(200);
  });

  it("DELETE requires the JSON content-type header too, and missing rules 404 (L2)", async () => {
    const created = await call("POST", "/api/rules", { body: { name: "delete-me" } });
    const noHeader = await call("DELETE", `/api/rules/${created.json.id}`, {
      headers: { "content-type": "text/plain" },
    });
    expect(noHeader.status).toBe(415);
    expect((await call("DELETE", `/api/rules/${created.json.id}`)).status).toBe(200);
    expect((await call("DELETE", `/api/rules/${created.json.id}`)).status).toBe(404);
  });
});

describe("H1 SSRF guard on custom provider URLs", () => {
  it("rejects private/loopback/metadata/non-http baseUrls at create", async () => {
    const bad = [
      "http://127.0.0.1:8787/v1",
      "http://[::1]/v1",
      "http://[::ffff:127.0.0.1]/v1",
      "http://10.0.0.5/v1",
      "http://172.16.0.9/v1",
      "http://192.168.1.1/v1",
      "http://169.254.169.254/latest/meta-data",
      "http://metadata.google.internal/computeMetadata/v1",
      "http://localhost:11434/v1",
      "http://printer.local/v1",
      "http://intranet/v1",
      "ftp://api.example.com/v1",
      "https://user:secret@api.example.com/v1",
      "not a url",
    ];
    for (const baseUrl of bad) {
      const res = await call("POST", "/api/providers", {
        body: { name: "Bad", baseUrl, model: "m" },
      });
      expect(res.status, baseUrl).toBe(400);
    }
  });

  it("unit: literal forms are normalized and judged", () => {
    expect(() => validateProviderBaseUrl("http://0x7f000001/v1")).toThrow(ProviderUrlError);
    expect(() => validateProviderBaseUrl("http://2130706433/v1")).toThrow(ProviderUrlError);
    expect(isPrivateIp("100.64.1.2")).toBe(true);
    expect(isPrivateIp("8.8.8.8")).toBe(false);
    expect(isPrivateIp("fd00::1")).toBe(true);
    expect(isPrivateIp("fe80::1")).toBe(true);
    expect(isPrivateIp("2606:4700:4700::1111")).toBe(false);
  });

  it("redirects to private addresses are refused; auth is stripped cross-origin", async () => {
    const seen: { url: string; authorization: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: URL, init: RequestInit) => {
        seen.push({
          url: url.toString(),
          authorization: new Headers(init.headers).get("authorization"),
        });
        if (url.hostname === "93.184.216.34") {
          return new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1/admin" },
          });
        }
        return new Response("{}", { status: 200 });
      }),
    );
    try {
      await expect(
        fetchProvider("https://93.184.216.34/v1/models", {
          headers: { authorization: "Bearer secret" },
        }),
      ).rejects.toBeInstanceOf(ProviderUrlError);
      expect(seen).toHaveLength(1);

      seen.length = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: URL, init: RequestInit) => {
          seen.push({
            url: url.toString(),
            authorization: new Headers(init.headers).get("authorization"),
          });
          if (url.hostname === "93.184.216.34") {
            return new Response(null, {
              status: 302,
              headers: { location: "https://93.184.216.35/v1/models" },
            });
          }
          return new Response("{}", { status: 200 });
        }),
      );
      const res = await fetchProvider("https://93.184.216.34/v1/models", {
        headers: { authorization: "Bearer secret" },
      });
      expect(res.status).toBe(200);
      expect(seen[0]?.authorization).toBe("Bearer secret");
      expect(seen[1]?.authorization).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  describe("stored local provider: env opt-in gates test/plan, errors stay generic", () => {
    let server: Server;
    let port = 0;
    let providerId = "";
    beforeAll(async () => {
      server = createServer((req, res) => {
        if (req.url === "/v1/models") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end("{}");
        } else if (req.url === "/fail/models") {
          res.writeHead(500, { "content-type": "text/plain" });
          res.end("internal secret detail");
        } else if (req.url === "/v1/chat/completions") {
          res.writeHead(500, { "content-type": "text/plain" });
          res.end("internal secret detail");
        } else {
          res.writeHead(404);
          res.end();
        }
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      port = typeof address === "object" && address ? address.port : 0;
    });
    afterAll(async () => {
      delete process.env.FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    /**
     * Planning is asynchronous now: the session is created immediately and
     * the plan note lands in a background fiber. Poll until it is stored.
     */
    const waitForPlanNote = async (sessionId: string): Promise<string> => {
      let last = "";
      for (let i = 0; i < 150; i++) {
        const res = await call("GET", `/api/sessions/${sessionId}`);
        last = (res.json.messages as { role: string; text: string }[])
          .filter((m) => m.role === "agent")
          .map((m) => m.text)
          .join("\n");
        if (last) return last;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return last;
    };

    it("creates under the opt-in, then test/plan are blocked without it", async () => {
      process.env.FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS = "1";
      const created = await call("POST", "/api/providers", {
        body: {
          name: "Local LLM",
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: "m",
          apiKey: "test-key",
        },
      });
      expect(created.status).toBe(201);
      providerId = created.json.id;

      const okTest = await call("POST", `/api/providers/${providerId}/test`);
      expect(okTest.json.ok).toBe(true);
      expect(okTest.json.detail).not.toContain("HTTP");

      delete process.env.FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS;
      const blocked = await call("POST", `/api/providers/${providerId}/test`);
      expect(blocked.json.ok).toBe(false);
      expect(blocked.json.detail).toContain("FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS=1");
      expect(blocked.json.detail).not.toContain("HTTP");

      const session = await call("POST", "/api/sessions", {
        body: { prompt: "Explore login", providerId },
      });
      expect(session.status).toBe(201);
      const note = await waitForPlanNote(session.json.id);
      expect(note).toContain("SSRF policy");
      expect(note).not.toContain("HTTP");

      // Updating to a private URL without the opt-in is rejected too.
      const update = await call("PUT", `/api/providers/${providerId}`, {
        body: { baseUrl: "http://127.0.0.1:9/v1" },
      });
      expect(update.status).toBe(400);
    });

    it("upstream 500s surface only generic detail/plan notes", async () => {
      process.env.FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS = "1";
      await call("PUT", `/api/providers/${providerId}`, {
        body: { baseUrl: `http://127.0.0.1:${port}/fail` },
      });
      const test = await call("POST", `/api/providers/${providerId}/test`);
      expect(test.json.ok).toBe(false);
      expect(test.json.detail).not.toContain("500");
      expect(test.json.detail).not.toContain("secret");

      await call("PUT", `/api/providers/${providerId}`, {
        body: { baseUrl: `http://127.0.0.1:${port}/v1` },
      });
      const session = await call("POST", "/api/sessions", {
        body: { prompt: "Explore checkout", providerId },
      });
      const note = await waitForPlanNote(session.json.id);
      expect(note).toContain("fell back to the simulated plan");
      expect(note).not.toContain("500");
      expect(note).not.toContain("secret");
      delete process.env.FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS;
    });
  });
});

describe("M5 serveStatic", () => {
  it("directories and missing assets 404; SPA fallback only for extensionless paths", async () => {
    const dist = mkdtempSync(join(tmpdir(), "fharentic-dist-"));
    mkdirSync(join(dist, "assets"));
    writeFileSync(join(dist, "index.html"), "<html>app</html>");
    writeFileSync(join(dist, "assets", "app.js"), "console.log(1)");
    const serve = makeServeStatic(dist);
    const get = async (path: string) => {
      const res = await Effect.runPromise(serve(path));
      const web = HttpServerResponse.toWeb(res);
      return { status: res.status, text: await web.text() };
    };
    try {
      expect(await get("/")).toMatchObject({ status: 200, text: "<html>app</html>" });
      expect((await get("/assets")).status).toBe(404);
      expect((await get("/assets/")).status).toBe(404);
      expect((await get("/assets/nope.js")).status).toBe(404);
      expect(await get("/assets/app.js")).toMatchObject({ status: 200, text: "console.log(1)" });
      expect(await get("/sessions/abc")).toMatchObject({ status: 200, text: "<html>app</html>" });
      expect((await get("/../../etc/passwd")).status).toBe(404);
      expect((await get("/%2e%2e/%2e%2e/etc/passwd")).status).toBe(404);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe("M6/M9 strict validation and body limits", () => {
  it("rejects coerced booleans, unknown checklist keys and arbitrary bodies", async () => {
    expect((await call("PUT", "/api/checklist", { body: { workspace: "false" } })).status).toBe(
      400,
    );
    expect((await call("PUT", "/api/checklist", { body: { bogus: true } })).status).toBe(400);
    expect(
      (await call("PUT", "/api/checklist", { body: { workspace: { nested: true } } })).status,
    ).toBe(400);
    expect((await call("PUT", "/api/checklist", { rawBody: "[true]" })).status).toBe(400);
    expect((await call("PUT", "/api/checklist", { rawBody: "{nope" })).status).toBe(400);
    const rules = await call("GET", "/api/rules");
    const ruleId = rules.json[0].id;
    expect((await call("PUT", `/api/rules/${ruleId}`, { body: { enabled: "false" } })).status).toBe(
      400,
    );
    expect((await call("PUT", `/api/rules/${ruleId}`, { body: {} })).status).toBe(400);
  });

  it("rejects invalid enums, unknown providerId and unknown keys", async () => {
    expect(
      (await call("POST", "/api/sessions", { body: { prompt: "x", platform: "Windows" } })).status,
    ).toBe(400);
    expect(
      (await call("POST", "/api/sessions", { body: { prompt: "x", mode: "Turbo" } })).status,
    ).toBe(400);
    expect(
      (await call("POST", "/api/sessions", { body: { prompt: "x", providerId: "nope" } })).status,
    ).toBe(404);
    expect((await call("POST", "/api/sessions", { body: { prompt: "x", extra: 1 } })).status).toBe(
      400,
    );
    const sessions = await call("GET", "/api/sessions");
    const session = sessions.json[0];
    expect(
      (
        await call("POST", `/api/sessions/${session.id}/findings`, {
          body: { title: "t", severity: "urgent" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call("PUT", `/api/sessions/${session.id}/test-cases/${session.testCases[0].id}`, {
          body: { status: "bogus" },
        })
      ).status,
    ).toBe(400);
    expect(
      (await call("POST", "/api/knowledge", { body: { group: "Sales", title: "t" } })).status,
    ).toBe(400);
  });

  it("enforces per-field length limits and the 1 MB body cap (413)", async () => {
    expect(
      (await call("POST", "/api/sessions", { body: { prompt: "x".repeat(10_001) } })).status,
    ).toBe(400);
    expect((await call("POST", "/api/rules", { body: { name: "x".repeat(201) } })).status).toBe(
      400,
    );
    const huge = await call("POST", "/api/rules", {
      rawBody: JSON.stringify({ name: "x", description: "a".repeat(1_000_001) }),
    });
    expect(huge.status).toBe(413);
  });
});

describe("M7 commandExists", () => {
  it("rejects directories, option-like names and shell syntax", async () => {
    const results = await Effect.runPromise(
      Effect.all([
        commandExists("/tmp"),
        commandExists("-a"),
        commandExists("--help"),
        commandExists("node; rm -rf /"),
        commandExists(process.execPath),
        commandExists("node"),
      ]),
    );
    expect(results).toEqual([false, false, false, false, true, true]);
  });
});

describe("L4 report escaping and L5 PORT validation", () => {
  it("escapes Markdown structure and HTML from user content", async () => {
    const created = await call("POST", "/api/sessions", {
      body: { prompt: "# Evil [click](https://x.example) <b>bold</b>" },
    });
    const sessionId = created.json.id;
    await call("POST", `/api/sessions/${sessionId}/findings`, {
      body: {
        title: "## Pwned [x](https://y.example)",
        severity: "high",
        area: "Auth",
        description: "# Heading\n<script>alert(1)</script>\n- injected list",
      },
    });
    const report = await call("GET", `/api/sessions/${sessionId}/report.md`);
    expect(report.status).toBe(200);
    expect(report.text).toContain("\\# Evil");
    expect(report.text).toContain("\\[click\\]");
    expect(report.text).toContain("\\<b\\>");
    expect(report.text).toContain("\\# Heading");
    expect(report.text).toContain("\\<script\\>");
    expect(report.text).not.toContain("\n# Heading");
    expect(report.text).not.toContain("<script>");
    expect(report.headers.get("content-disposition")).toMatch(
      /^attachment; filename="fharentic-[A-Za-z0-9._-]+-report\.md"$/,
    );
  });

  it("parsePort accepts 1-65535 and rejects the rest clearly", () => {
    expect(parsePort(undefined)).toBe(8787);
    expect(parsePort("8787")).toBe(8787);
    expect(parsePort("1")).toBe(1);
    expect(parsePort("65535")).toBe(65535);
    for (const bad of ["abc", "0", "65536", "-1", "87.5", "8787x"]) {
      expect(() => parsePort(bad), bad).toThrow(/Invalid PORT/);
    }
  });
});
