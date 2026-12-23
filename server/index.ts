import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import type { Db, Finding, Platform, Provider, Session, Step, TestCase } from "../shared/types.js";

const PORT = Number(process.env.PORT ?? 8787);
const ROOT = process.cwd();
const DATA_DIR = join(ROOT, "data");
const DB_FILE = join(DATA_DIR, "db.json");
const DIST = join(ROOT, "dist");

type StoredProvider = Provider & { apiKey?: string };
type StoredDb = Omit<Db, "providers"> & { providers: StoredProvider[] };
const now = () => new Date().toISOString();
const id = () => randomUUID().slice(0, 8);

function step(label: string, detail: string, status: Step["status"] = "pending"): Step {
  return { id: id(), label, detail, status, at: status === "done" ? now() : null };
}
function finding(title: string, severity: Finding["severity"], area: string, description: string): Finding {
  return {
    id: id(), title, severity, area, description,
    repro: "1. Open the area above.\n2. Follow the main flow.\n3. Observe the result.",
    expected: "Behaviour matches the product rule for this area.",
    actual: description, evidence: "", status: "open",
  };
}
function testCase(title: string, status: TestCase["status"] = "untested"): TestCase {
  return { id: id(), title, status, note: "" };
}

function seedSession(
  title: string, prompt: string, platform: Platform, minsAgo: number,
  findings: Finding[], summary: string,
): Session {
  const created = new Date(Date.now() - minsAgo * 60_000).toISOString();
  const labels: [string, string][] = [
    ["Plan the exploration", "Break the prompt into areas to cover and risks to probe."],
    ["Open the target and sign in", "Reach the starting screen and confirm the session state."],
    ["Walk the main flow", "Follow the primary path end to end, noting friction."],
    ["Probe edge cases", "Empty states, invalid input, back navigation, slow responses."],
    ["Compile findings", "Group observations by severity with reproduction notes."],
  ];
  return {
    id: id(), title, prompt, platform, mode: "Explore", status: "completed",
    simulated: true, providerName: "Simulated (built-in)", model: "simulated-v1", seed: true, createdAt: created, updatedAt: created,
    durationSec: 240 + findings.length * 35,
    charter: prompt, notes: "", script: "",
    steps: labels.map(([l, d]) => ({ ...step(l, d, "done"), at: created })),
    testCases: [
      testCase("Main flow completes without error", "pass"),
      testCase("Invalid input shows a clear message", findings.length ? "fail" : "pass"),
      testCase("Empty state offers a next action", "pass"),
      testCase("Back navigation keeps entered data", "blocked"),
    ],
    findings,
    messages: [
      { id: id(), role: "user", text: prompt, at: created },
      { id: id(), role: "agent", text: summary, at: created },
    ],
    summary,
  };
}

function seed(): StoredDb {
  return {
    providers: [
      { id: "simulated", kind: "simulated", name: "Simulated (built-in)", baseUrl: "", model: "simulated-v1", command: "", apiKeySet: false, installed: true, builtin: true },
      { id: "opencode", kind: "cli", name: "OpenCode", baseUrl: "", model: "", command: "opencode", apiKeySet: false, installed: null, builtin: true },
      { id: "codex", kind: "cli", name: "Codex", baseUrl: "", model: "", command: "codex", apiKeySet: false, installed: null, builtin: true },
      { id: "claude", kind: "cli", name: "Claude", baseUrl: "", model: "", command: "claude", apiKeySet: false, installed: null, builtin: true },
    ],
    activeProviderId: "simulated",
    sessions: [
      seedSession(
        "Simple POS exploratory testing",
        "Explore the POS checkout flow: add items, apply a discount, pay, and check the receipt.",
        "Web", 180,
        [
          finding("Discount can be applied twice", "high", "Checkout",
            "Applying the same voucher code a second time stacks the discount instead of showing an error."),
          finding("Receipt total ignores tax after refund", "medium", "Receipt",
            "After a partial refund the reprinted receipt shows the pre-tax total."),
          finding("Search field loses focus after scan", "low", "Catalog",
            "After scanning a barcode the focus moves to the body, so the next scan is dropped."),
        ],
        "Checkout works end to end, but discount stacking is a real money bug. Two smaller issues in receipt and catalog search.",
      ),
      seedSession(
        "Login and password reset sweep",
        "Test sign-in, wrong password handling, and the password reset email flow.",
        "Web", 1440,
        [
          finding("Reset link stays valid after use", "critical", "Auth",
            "The same password reset link can be reused within its expiry window."),
          finding("No rate limit message on lockout", "medium", "Auth",
            "After repeated failures the form silently stops responding instead of explaining the lockout."),
        ],
        "Reset link reuse is critical and should block release. Lockout UX needs a clear message.",
      ),
      seedSession(
        "Mobile onboarding first run",
        "Walk the iOS onboarding: welcome, permissions, first project creation.",
        "iOS", 2880,
        [
          finding("Permission prompt appears before context", "medium", "Onboarding",
            "The notification permission dialog shows before the app explains why it needs it."),
        ],
        "Onboarding is short and clear; only the early permission prompt hurts conversion.",
      ),
    ],
    rules: [
      { id: id(), name: "Never pay with a real card", group: "Safety", description: "Use test payment methods only, even on staging.", enabled: true },
      { id: id(), name: "Screenshot every failure", group: "Evidence", description: "Attach a screenshot and the exact steps to each finding.", enabled: true },
      { id: id(), name: "Check empty and error states", group: "Coverage", description: "Every list and form gets an empty-state and error-state pass.", enabled: true },
      { id: id(), name: "Keyboard-only pass on forms", group: "Accessibility", description: "Complete each form with keyboard only; focus must stay visible.", enabled: false },
    ],
    knowledge: [
      { id: id(), group: "Product", title: "Checkout rules", body: "One voucher per order. Tax is calculated after discount." },
      { id: id(), group: "Product", title: "Supported platforms", body: "Web first, then iOS and Android. macOS is internal only." },
      { id: id(), group: "Engineering", title: "Test accounts", body: "Demo account reference: staging QA user (password in your password manager — never stored here). Never use production data." },
      { id: id(), group: "Engineering", title: "Release checklist", body: "Smoke the login, checkout, and report flows before every release." },
    ],
    settings: { name: "Aldi", email: "aldifahriziilmawan@gmail.com", workspace: "faray", role: "QA Engineer" },
    checklist: {},
  };
}

mkdirSync(DATA_DIR, { recursive: true });
let db: StoredDb;
if (existsSync(DB_FILE)) {
  db = JSON.parse(readFileSync(DB_FILE, "utf8")) as StoredDb;
} else {
  db = seed();
  save();
}
function save() {
  writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

// --- Simulated run engine -------------------------------------------------
// v1 has no AI provider or real browser yet. A run advances through planned
// steps on a timer and produces findings derived from the prompt keywords.
// The UI labels this honestly as a simulated run.
const timers = new Map<string, ReturnType<typeof setInterval>>();

function planSteps(prompt: string): Step[] {
  const p = prompt.toLowerCase();
  const areas: [string, string][] = [
    ["Plan the exploration", `Break "${prompt.slice(0, 80)}" into areas, risks, and checks.`],
    ["Open the target", "Reach the starting screen and confirm the initial state."],
  ];
  if (/login|sign|auth|password/.test(p))
    areas.push(["Probe authentication", "Valid and invalid credentials, lockout, reset flow."]);
  if (/checkout|pay|cart|discount|voucher/.test(p))
    areas.push(["Walk the checkout", "Cart, discount, payment, receipt, and refund paths."]);
  if (/form|input|search|filter/.test(p))
    areas.push(["Stress inputs", "Empty, oversized, and malformed input; keyboard-only pass."]);
  areas.push(
    ["Walk the main flow", "Follow the primary path end to end, noting friction."],
    ["Probe edge cases", "Empty states, back navigation, double submits, slow responses."],
    ["Compile findings", "Group observations by severity with reproduction notes."],
  );
  return areas.map(([l, d]) => step(l, d));
}

function simulatedFindings(prompt: string): Finding[] {
  const p = prompt.toLowerCase();
  const out: Finding[] = [];
  if (/checkout|pay|cart|discount|voucher/.test(p))
    out.push(finding("Double submit creates two orders", "high", "Checkout",
      "Simulated finding: clicking Pay twice quickly submits the order twice. Verify against the real app."));
  if (/login|sign|auth|password/.test(p))
    out.push(finding("Session survives password change", "medium", "Auth",
      "Simulated finding: other sessions stay signed in after a password change. Verify against the real app."));
  out.push(finding("Empty state has no next action", "low", "UX",
    "Simulated finding: an empty list shows text but no button to create the first item."));
  return out;
}

function runSession(session: Session) {
  if (timers.has(session.id)) return;
  const started = Date.now();
  const tick = () => {
    const current = db.sessions.find((s) => s.id === session.id);
    if (!current) return stop();
    const running = current.steps.find((s) => s.status === "running");
    if (running) {
      running.status = "done";
      running.at = now();
    }
    const next = current.steps.find((s) => s.status === "pending");
    if (next) {
      next.status = "running";
      next.at = now();
    } else {
      current.status = "completed";
      current.durationSec = Math.max(1, Math.round((Date.now() - started) / 1000));
      if (current.findings.length === 0) current.findings = simulatedFindings(current.prompt);
      current.testCases = current.testCases.map((tc, i) => ({
        ...tc, status: tc.status !== "untested" ? tc.status : i === 1 && current.findings.length ? "fail" : "pass",
      }));
      current.summary =
        `Simulated run finished: ${current.steps.length} steps, ${current.findings.length} finding(s). ` +
        "Connect an AI provider and a real browser to replace this simulation.";
      current.messages.push({ id: id(), role: "agent", text: current.summary, at: now() });
      stop();
    }
    current.updatedAt = now();
    save();
  };
  const stop = () => {
    const t = timers.get(session.id);
    if (t) clearInterval(t);
    timers.delete(session.id);
  };
  tick();
  timers.set(session.id, setInterval(tick, 1400));
}

// --- Providers -------------------------------------------------------------
function publicProvider(p: StoredProvider): Provider {
  const { apiKey: _key, ...rest } = p;
  return { ...rest, apiKeySet: Boolean(p.apiKey) };
}
function commandExists(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!/^[\w.-]+$/.test(command)) return resolve(false);
    execFile("which", [command], { timeout: 3000 }, (err) => resolve(!err));
  });
}
async function planWithCustomProvider(p: StoredProvider, prompt: string): Promise<Step[]> {
  const base = p.baseUrl.replace(/\/+$/, "");
  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${p.apiKey}` },
    body: JSON.stringify({
      model: p.model,
      messages: [
        { role: "system", content: "You plan QA exploratory testing. Reply ONLY with a JSON array of 5-7 objects {\"label\": string, \"detail\": string}." },
        { role: "user", content: prompt },
      ],
      temperature: 0.3,
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = data.choices?.[0]?.message?.content ?? "";
  const match = text.match(/\[[\s\S]*\]/);
  if (!match) throw new Error("provider returned no step list");
  const parsed = JSON.parse(match[0]) as { label: string; detail: string }[];
  if (!Array.isArray(parsed) || !parsed.length) throw new Error("provider returned an empty plan");
  return parsed.slice(0, 10).map((x) => step(String(x.label), String(x.detail ?? "")));
}

// --- HTTP plumbing ---------------------------------------------------------
function send(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
  res.end(text);
}
async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return {}; }
}
const MIME: Record<string, string> = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".json": "application/json",
};
function serveStatic(res: ServerResponse, urlPath: string) {
  const rel = urlPath === "/" ? "index.html" : normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
  let file = join(DIST, rel);
  if (!existsSync(file)) file = join(DIST, "index.html");
  if (!existsSync(file)) {
    res.writeHead(503, { "content-type": "text/plain" });
    return res.end("Web build not found. Run `npm run build` first, or use `npm run dev`.");
  }
  const body = readFileSync(file);
  res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
  const path = url.pathname;
  const method = req.method ?? "GET";
  try {
    if (path === "/api/health") return send(res, 200, { ok: true, app: "fharentic", sessions: db.sessions.length });

    if (path === "/api/sessions" && method === "GET")
      return send(res, 200, [...db.sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));

    if (path === "/api/sessions" && method === "POST") {
      const body = await readJson(req);
      const prompt = String(body.prompt ?? "").trim();
      if (!prompt) return send(res, 400, { error: "prompt is required" });
      const platform = (["Web", "iOS", "Android", "macOS"].includes(String(body.platform))
        ? String(body.platform) : "Web") as Platform;
      const provider = db.providers.find((p) => p.id === String(body.providerId ?? db.activeProviderId))
        ?? db.providers[0];
      let steps = planSteps(prompt);
      let planNote = "";
      if (provider.kind === "custom" && provider.apiKey) {
        const planned = await planWithCustomProvider(provider, prompt).catch((e: Error) => {
          planNote = `Provider planning failed (${e.message}); fell back to the simulated plan.`;
          return null;
        });
        if (planned) { steps = planned; planNote = `Steps planned by ${provider.name} (${provider.model}). Execution is still simulated in v1.`; }
      } else if (provider.kind === "cli") {
        planNote = `${provider.name} CLI execution is not wired yet; this run is simulated.`;
      }
      const session: Session = {
        id: id(),
        title: prompt.length > 56 ? prompt.slice(0, 56) + "…" : prompt,
        prompt, platform, mode: String(body.mode ?? "Explore"),
        status: "running", simulated: true, providerName: provider.name, model: provider.model || "—",
        createdAt: now(), updatedAt: now(), durationSec: 0,
        charter: String(body.charter ?? prompt), notes: "", script: String(body.script ?? ""),
        steps,
        testCases: [
          testCase("Main flow completes without error"),
          testCase("Invalid input shows a clear message"),
          testCase("Empty state offers a next action"),
          testCase("Double submit is prevented"),
        ],
        findings: [],
        messages: [
          { id: id(), role: "user", text: prompt, at: now() },
          ...(planNote ? [{ id: id(), role: "agent" as const, text: planNote, at: now() }] : []),
        ],
        summary: "",
      };
      db.sessions.unshift(session);
      save();
      runSession(session);
      return send(res, 201, session);
    }

    const sessionMatch = path.match(/^\/api\/sessions\/([\w-]+)(\/messages)?$/);
    if (sessionMatch) {
      const session = db.sessions.find((s) => s.id === sessionMatch[1]);
      if (!session) return send(res, 404, { error: "session not found" });
      if (method === "GET" && !sessionMatch[2]) return send(res, 200, session);
      if (method === "POST" && sessionMatch[2]) {
        const body = await readJson(req);
        const text = String(body.text ?? "").trim();
        if (!text) return send(res, 400, { error: "text is required" });
        session.messages.push({ id: id(), role: "user", text, at: now() });
        session.steps.push(
          step("Follow-up: " + (text.length > 48 ? text.slice(0, 48) + "…" : text),
            "Re-check the requested area and update findings."),
          step("Update findings", "Merge new observations into the report."),
        );
        session.status = "running";
        session.updatedAt = now();
        save();
        runSession(session);
        return send(res, 200, session);
      }
    }

    const tcMatch = path.match(/^\/api\/sessions\/([\w-]+)\/test-cases\/([\w-]+)$/);
    if (tcMatch && method === "PUT") {
      const session = db.sessions.find((s) => s.id === tcMatch[1]);
      const tc = session?.testCases.find((t) => t.id === tcMatch[2]);
      if (!session || !tc) return send(res, 404, { error: "test case not found" });
      const body = await readJson(req);
      if (["untested", "pass", "fail", "blocked"].includes(String(body.status)))
        tc.status = body.status as TestCase["status"];
      if (body.note !== undefined) tc.note = String(body.note);
      session.updatedAt = now(); save();
      return send(res, 200, tc);
    }
    const metaMatch = path.match(/^\/api\/sessions\/([\w-]+)\/meta$/);
    if (metaMatch && method === "PUT") {
      const session = db.sessions.find((s) => s.id === metaMatch[1]);
      if (!session) return send(res, 404, { error: "session not found" });
      const body = await readJson(req);
      if (body.charter !== undefined) session.charter = String(body.charter);
      if (body.notes !== undefined) session.notes = String(body.notes);
      if (body.script !== undefined) session.script = String(body.script);
      session.updatedAt = now(); save();
      return send(res, 200, session);
    }
    const addFindingMatch = path.match(/^\/api\/sessions\/([\w-]+)\/findings$/);
    if (addFindingMatch && method === "POST") {
      const session = db.sessions.find((s) => s.id === addFindingMatch[1]);
      if (!session) return send(res, 404, { error: "session not found" });
      const body = await readJson(req);
      const title = String(body.title ?? "").trim();
      if (!title) return send(res, 400, { error: "title is required" });
      const f = finding(title,
        (["critical","high","medium","low"].includes(String(body.severity)) ? String(body.severity) : "medium") as Finding["severity"],
        String(body.area ?? "General"), String(body.description ?? ""));
      f.repro = String(body.repro ?? f.repro);
      f.expected = String(body.expected ?? "");
      f.actual = String(body.actual ?? f.actual);
      f.evidence = String(body.evidence ?? "");
      session.findings.unshift(f);
      session.updatedAt = now(); save();
      return send(res, 201, f);
    }
    const reportMatch = path.match(/^\/api\/sessions\/([\w-]+)\/report\.md$/);
    if (reportMatch && method === "GET") {
      const s = db.sessions.find((x) => x.id === reportMatch[1]);
      if (!s) return send(res, 404, { error: "session not found" });
      const md = [
        `# ${s.title}`, "",
        `- Platform: ${s.platform} · Status: ${s.status} · Simulated run: yes (v1)`,
        `- Charter: ${s.charter}`, "",
        "## Summary", s.summary || "(run not finished)", "",
        "## Test cases",
        ...s.testCases.map((t) => `- [${t.status}] ${t.title}${t.note ? ` — ${t.note}` : ""}`),
        "", "## Findings",
        ...s.findings.flatMap((f) => [
          `### [${f.severity}] ${f.title} (${f.area})`, "",
          f.description, "", "**Steps to reproduce**", f.repro, "",
          `**Expected:** ${f.expected}`, `**Actual:** ${f.actual}`,
          f.evidence ? `**Evidence:** ${f.evidence}` : "", "",
        ]),
        s.notes ? `## Notes\n${s.notes}` : "",
      ].join("\n");
      res.writeHead(200, { "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="fharentic-${s.id}-report.md"` });
      return res.end(md);
    }

    if (path === "/api/providers" && method === "GET") {
      for (const p of db.providers)
        if (p.kind === "cli") p.installed = await commandExists(p.command);
      return send(res, 200, {
        providers: db.providers.map(publicProvider),
        activeProviderId: db.activeProviderId,
      });
    }
    if (path === "/api/providers" && method === "POST") {
      const body = await readJson(req);
      const name = String(body.name ?? "").trim();
      const baseUrl = String(body.baseUrl ?? "").trim();
      const model = String(body.model ?? "").trim();
      if (!name || !baseUrl || !model)
        return send(res, 400, { error: "name, baseUrl and model are required" });
      const p: StoredProvider = {
        id: id(), kind: "custom", name, baseUrl, model, command: "",
        apiKey: String(body.apiKey ?? ""), apiKeySet: Boolean(body.apiKey),
        installed: null, builtin: false,
      };
      db.providers.push(p); save();
      return send(res, 201, publicProvider(p));
    }
    if (path === "/api/providers/active" && method === "PUT") {
      const body = await readJson(req);
      const p = db.providers.find((x) => x.id === String(body.providerId));
      if (!p) return send(res, 404, { error: "provider not found" });
      if (body.model !== undefined) p.model = String(body.model);
      db.activeProviderId = p.id; save();
      return send(res, 200, { activeProviderId: db.activeProviderId });
    }
    const provMatch = path.match(/^\/api\/providers\/([\w-]+)(\/test)?$/);
    if (provMatch) {
      const p = db.providers.find((x) => x.id === provMatch[1]);
      if (!p) return send(res, 404, { error: "provider not found" });
      if (method === "POST" && provMatch[2]) {
        if (p.kind === "simulated")
          return send(res, 200, { ok: true, detail: "Built-in simulated provider is ready." });
        if (p.kind === "cli") {
          const found = await commandExists(p.command);
          p.installed = found; save();
          return send(res, 200, { ok: found,
            detail: found ? `Command "${p.command}" found on this machine. Execution wiring is next.`
                          : `Command "${p.command}" not found on this machine.` });
        }
        try {
          const base = p.baseUrl.replace(/\/+$/, "");
          const r = await fetch(`${base}/models`, {
            headers: p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {},
            signal: AbortSignal.timeout(8000),
          });
          return send(res, 200, { ok: r.ok,
            detail: r.ok ? `Reached ${base}/models (HTTP ${r.status}).`
                         : `${base}/models answered HTTP ${r.status}.` });
        } catch (e) {
          return send(res, 200, { ok: false,
            detail: `Could not reach ${p.baseUrl}: ${(e as Error).message}` });
        }
      }
      if (method === "PUT" && !provMatch[2]) {
        const body = await readJson(req);
        if (body.name !== undefined) p.name = String(body.name);
        if (body.baseUrl !== undefined) p.baseUrl = String(body.baseUrl);
        if (body.model !== undefined) p.model = String(body.model);
        if (body.command !== undefined && p.kind === "cli") p.command = String(body.command);
        if (body.apiKey) p.apiKey = String(body.apiKey);
        save();
        return send(res, 200, publicProvider(p));
      }
      if (method === "DELETE" && !provMatch[2]) {
        if (p.builtin) return send(res, 400, { error: "built-in providers cannot be deleted" });
        db.providers = db.providers.filter((x) => x.id !== p.id);
        if (db.activeProviderId === p.id) db.activeProviderId = "simulated";
        save();
        return send(res, 200, { ok: true });
      }
    }

    if (path === "/api/settings" && method === "GET") return send(res, 200, db.settings);
    if (path === "/api/settings" && method === "PUT") {
      const body = await readJson(req);
      db.settings = {
        name: String(body.name ?? db.settings.name),
        email: String(body.email ?? db.settings.email),
        workspace: String(body.workspace ?? db.settings.workspace),
        role: String(body.role ?? db.settings.role),
      };
      save();
      return send(res, 200, db.settings);
    }

    if (path === "/api/checklist" && method === "GET") return send(res, 200, db.checklist);
    if (path === "/api/checklist" && method === "PUT") {
      const body = await readJson(req);
      db.checklist = Object.fromEntries(
        Object.entries(body).map(([k, v]) => [k, Boolean(v)]),
      );
      save();
      return send(res, 200, db.checklist);
    }

    if (path === "/api/rules" && method === "GET") return send(res, 200, db.rules);
    if (path === "/api/rules" && method === "POST") {
      const body = await readJson(req);
      const name = String(body.name ?? "").trim();
      if (!name) return send(res, 400, { error: "name is required" });
      const rule = {
        id: id(), name,
        group: String(body.group ?? "General").trim() || "General",
        description: String(body.description ?? "").trim(),
        enabled: true,
      };
      db.rules.unshift(rule);
      save();
      return send(res, 201, rule);
    }
    const ruleMatch = path.match(/^\/api\/rules\/([\w-]+)$/);
    if (ruleMatch && method === "DELETE") {
      db.rules = db.rules.filter((r) => r.id !== ruleMatch[1]);
      save();
      return send(res, 200, { ok: true });
    }
    if (ruleMatch && method === "PUT") {
      const body = await readJson(req);
      const rule = db.rules.find((r) => r.id === ruleMatch[1]);
      if (!rule) return send(res, 404, { error: "rule not found" });
      rule.enabled = Boolean(body.enabled);
      save();
      return send(res, 200, rule);
    }

    if (path === "/api/knowledge" && method === "GET") return send(res, 200, db.knowledge);
    if (path === "/api/knowledge" && method === "POST") {
      const body = await readJson(req);
      const title = String(body.title ?? "").trim();
      if (!title) return send(res, 400, { error: "title is required" });
      const entry = {
        id: id(),
        group: (body.group === "Engineering" ? "Engineering" : "Product") as "Product" | "Engineering",
        title, body: String(body.body ?? "").trim(),
      };
      db.knowledge.unshift(entry);
      save();
      return send(res, 201, entry);
    }

    if (path === "/api/quarantine" && method === "GET") {
      const items = db.sessions.flatMap((s) =>
        s.findings
          .filter((f) => f.status === "quarantined")
          .map((f) => ({ ...f, sessionId: s.id, sessionTitle: s.title })),
      );
      return send(res, 200, items);
    }
    const qMatch = path.match(/^\/api\/findings\/([\w-]+)\/status$/);
    if (qMatch && method === "PUT") {
      const body = await readJson(req);
      const status = String(body.status ?? "open");
      if (!["open", "quarantined", "resolved"].includes(status))
        return send(res, 400, { error: "invalid status" });
      for (const s of db.sessions) {
        const f = s.findings.find((x) => x.id === qMatch[1]);
        if (f) { f.status = status as Finding["status"]; save(); return send(res, 200, f); }
      }
      return send(res, 404, { error: "finding not found" });
    }

    if (path.startsWith("/api/")) return send(res, 404, { error: "not found" });
    return serveStatic(res, path);
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: "internal error" });
  }
});

server.listen(PORT, () => {
  console.log(`Fharentic API on http://localhost:${PORT} (data: ${DB_FILE})`);
});
