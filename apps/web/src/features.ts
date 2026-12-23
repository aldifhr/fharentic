/**
 * Client-side shapes for the clone-feature APIs (tests, schedules, analytics,
 * triage, PR testing, feature map). The server contract fixes the paths; the
 * payload shapes are normalized defensively here so the UI renders honestly
 * whatever reasonable variant arrives, and shows a banner instead of
 * crashing when an endpoint is not ready yet.
 */

type Rec = Record<string, unknown>;

function asRecord(v: unknown): Rec {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {};
}

function asArray(raw: unknown, keys: string[]): unknown[] {
  if (Array.isArray(raw)) return raw;
  const rec = asRecord(raw);
  for (const key of keys) if (Array.isArray(rec[key])) return rec[key] as unknown[];
  return [];
}

function str(rec: Rec, ...keys: string[]): string {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === "string" && v) return v;
    if (typeof v === "number") return String(v);
  }
  return "";
}

function num(rec: Rec, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const v = rec[key];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  }
  return undefined;
}

function bool(rec: Rec, ...keys: string[]): boolean {
  return keys.some((key) => rec[key] === true);
}

function strList(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === "string");
  if (typeof v === "string" && v)
    return v
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  return [];
}

// --- Feature map -------------------------------------------------------------

export interface FeatureInfo {
  id: string;
  area: string;
  detail: string;
  /** working | partial | building | not-available (server may send others). */
  status: string;
  reason?: string;
}

/**
 * Honest static fallback mirroring FEATURE-MAP.md, used only when
 * GET /api/features does not answer. Statuses match the map; partial and
 * not-available entries state their limits, never faked as working.
 */
export const STATIC_FEATURES: FeatureInfo[] = [
  {
    id: "qa-agent",
    area: "QA agent",
    detail:
      "Brief → cases → real Playwright run → second clean reproduction → findings → regression YAML (bounded parallel YAML runs, no hosted fleet)",
    status: "partial",
  },
  {
    id: "test-selection",
    area: "Test selection",
    detail: "Git diff mapped to saved YAML tests, with reasons and full-suite fallback",
    status: "working",
  },
  {
    id: "classification",
    area: "Failure classification",
    detail: "Application bug / test authorship / test setup / infrastructure, manual override",
    status: "working",
  },
  {
    id: "triage",
    area: "AI triage",
    detail:
      "Grouped failures, proposed regression YAML you approve before anything changes (heuristic grouping, not an LLM)",
    status: "partial",
  },
  {
    id: "web-testing",
    area: "Web app testing",
    detail: "YAML tests in repo, label/role locators, Chromium",
    status: "working",
  },
  {
    id: "mobile",
    area: "Mobile testing",
    detail: "Playwright device-viewport emulation for web",
    status: "partial",
    reason:
      "Native iOS/Android belum tersedia — needs a simulator/emulator and app builds, which this local tool does not provision.",
  },
  {
    id: "regression",
    area: "Regression testing",
    detail: "Saved YAML suites, local schedules, run history, JUnit/JSON export",
    status: "working",
  },
  {
    id: "pr-testing",
    area: "PR testing",
    detail:
      "PR link + preview URL, planned checks, Markdown summary to paste (no GitHub App, no automatic posting)",
    status: "partial",
  },
  {
    id: "e2e",
    area: "End-to-end testing",
    detail:
      "YAML flows, API steps, route mocks, visual-diff baseline (OTP manual, no provisioned inbox)",
    status: "partial",
  },
  {
    id: "exploratory",
    area: "Exploratory testing",
    detail: "Programmed exploration from a brief, reproduction run, honest blocked report",
    status: "partial",
  },
  {
    id: "a11y",
    area: "Accessibility audits",
    detail: "axe-core on visited states, WCAG 2.0/2.1/2.2 A+AA tags — not a certification",
    status: "working",
  },
  {
    id: "hosted",
    area: "Hosted browsers",
    detail: "Cloud browser grid",
    status: "not-available",
    reason:
      "Belum tersedia — runs execute in local Chromium only; there is no hosted infrastructure.",
  },
  {
    id: "github-app",
    area: "GitHub App automation",
    detail: "Automatic PR triggers and checks",
    status: "not-available",
    reason:
      "Belum tersedia — no GitHub App is installed; PR testing is started manually with a PR link + preview URL.",
  },
  {
    id: "otp-inbox",
    area: "Provisioned OTP inbox",
    detail: "Automatic email/SMS one-time codes",
    status: "not-available",
    reason: "Belum tersedia — no inbox is provisioned; OTP codes are entered manually by Aldi.",
  },
  {
    id: "pr-posting",
    area: "Automatic PR posting",
    detail: "Posting results to the pull request",
    status: "not-available",
    reason:
      "Belum tersedia — the Markdown summary is copy-paste only; posting needs Aldi's explicit per-post approval.",
  },
];

export function normalizeFeatures(raw: unknown): FeatureInfo[] | null {
  const items = asArray(raw, ["features", "items", "areas"]);
  const features = items
    .map((item, i): FeatureInfo | null => {
      const rec = asRecord(item);
      const area = str(rec, "area", "name", "title", "label");
      if (!area) return null;
      return {
        id: str(rec, "id", "key") || `feature-${i}`,
        area,
        detail: str(rec, "detail", "description", "localEquivalent", "equivalent", "desc"),
        status: (str(rec, "status", "state") || "building").toLowerCase().replace(/[\s_]+/g, "-"),
        reason: str(rec, "reason", "note", "limit", "limits") || undefined,
      };
    })
    .filter((f): f is FeatureInfo => f !== null);
  return features.length > 0 ? features : null;
}

// --- Saved YAML tests + runs ---------------------------------------------------

export interface SavedTest {
  id: string;
  name: string;
  path: string;
  description: string;
  url: string;
  labels: string[];
  quarantined: boolean;
  error?: string;
}

export interface TestSuite {
  tests: SavedTest[];
  modules: { id: string; path: string; description: string }[];
  errors: { path: string; error: string }[];
}

export function normalizeTests(raw: unknown): SavedTest[] {
  return asArray(raw, ["tests", "items"])
    .map((item): SavedTest | null => {
      const rec = asRecord(item);
      const id = str(rec, "id", "testId", "path", "file");
      if (!id) return null;
      return {
        id,
        name: str(rec, "name", "title") || id,
        path: str(rec, "path", "file", "filePath"),
        description: str(rec, "description", "desc"),
        url: str(rec, "url", "targetUrl"),
        labels: strList(rec.labels ?? rec.tags),
        quarantined: bool(rec, "quarantined", "quarantine", "isQuarantined"),
        error: str(rec, "error") || undefined,
      };
    })
    .filter((t): t is SavedTest => t !== null);
}

/** GET /api/tests: { tests, modules, errors } (bare array also accepted). */
export function normalizeTestSuite(raw: unknown): TestSuite {
  const rec = asRecord(raw);
  return {
    tests: normalizeTests(raw),
    modules: asArray(rec.modules, ["modules"]).map((item) => {
      const m = asRecord(item);
      return {
        id: str(m, "id", "path"),
        path: str(m, "path", "file"),
        description: str(m, "description", "desc"),
      };
    }),
    errors: asArray(rec.errors, ["errors"]).map((item) => {
      const e = asRecord(item);
      return { path: str(e, "path", "file"), error: str(e, "error", "message") };
    }),
  };
}

interface TestRunResult {
  id: string;
  name: string;
  status: string;
  durationSec?: number;
  error?: string;
}

export interface TestRun {
  id: string;
  status: string;
  startedAt?: string;
  durationSec?: number;
  passed: number;
  failed: number;
  blocked: number;
  results: TestRunResult[];
}

function durationSec(rec: Rec): number | undefined {
  const sec = num(rec, "durationSec", "durationSeconds");
  if (sec !== undefined) return sec;
  const ms = num(rec, "durationMs", "durationMillis");
  return ms !== undefined ? Math.round(ms / 100) / 10 : undefined;
}

export function normalizeTestRun(raw: unknown): TestRun | null {
  const rec = asRecord(asRecord(raw).run ?? raw);
  const results = asArray(rec.results ?? rec.tests ?? rec.cases, ["results"]).map((item) => {
    const r = asRecord(item);
    return {
      id: str(r, "testId", "id", "path"),
      name: str(r, "name", "title", "testId", "id"),
      status: (str(r, "status", "outcome") || "unknown").toLowerCase(),
      durationSec: durationSec(r),
      error: str(r, "error") || undefined,
    } satisfies TestRunResult;
  });
  const count = (statuses: string[], ...keys: string[]) =>
    num(rec, ...keys) ?? results.filter((r) => statuses.includes(r.status)).length;
  const id = str(rec, "id", "runId");
  if (!id && results.length === 0 && !str(rec, "status")) return null;
  return {
    id: id || "latest",
    status: (str(rec, "status", "outcome") || "completed").toLowerCase(),
    startedAt: str(rec, "startedAt", "createdAt", "at") || undefined,
    durationSec:
      durationSec(rec) ??
      (() => {
        const start = Date.parse(str(rec, "startedAt"));
        const finish = Date.parse(str(rec, "finishedAt"));
        return Number.isFinite(start) && Number.isFinite(finish) && finish >= start
          ? Math.round((finish - start) / 100) / 10
          : undefined;
      })(),
    passed: count(["pass", "passed"], "passed", "pass", "passCount"),
    failed: count(["fail", "failed"], "failed", "fail", "failCount"),
    blocked: count(["blocked"], "blocked", "blockedCount"),
    results,
  };
}

export function normalizeTestRuns(raw: unknown): TestRun[] {
  return asArray(raw, ["runs", "testRuns", "items"])
    .map((item) => normalizeTestRun(item))
    .filter((r): r is TestRun => r !== null);
}

// --- Test selection --------------------------------------------------------------

export interface SelectionResult {
  selected: { id: string; reason: string }[];
  changedFiles: string[];
  skipped: string[];
  fallbackFull: boolean;
  note: string;
}

export function normalizeSelection(raw: unknown): SelectionResult {
  const rec = asRecord(raw);
  const selected = asArray(rec.selected ?? rec.tests ?? rec.selection, ["selected"]).map((item) => {
    if (typeof item === "string") return { id: item, reason: "" };
    const r = asRecord(item);
    const reasons = strList(r.reasons);
    return {
      id: str(r, "testId", "id", "path"),
      reason: str(r, "reason", "why") || reasons.join("; "),
    };
  });
  const fallbackRaw = rec.fallback ?? rec.fallbackFull ?? rec.fullSuite;
  return {
    selected: selected.filter((s) => s.id),
    changedFiles: strList(rec.changedFiles),
    skipped: asArray(rec.skipped, ["skipped"])
      .map((item) =>
        typeof item === "string" ? item : str(asRecord(item), "testId", "id", "path"),
      )
      .filter(Boolean),
    fallbackFull:
      fallbackRaw === true ||
      (typeof fallbackRaw === "string" && /full/i.test(fallbackRaw)) ||
      bool(rec, "fallbackFull", "fullSuiteFallback"),
    note: str(rec, "note", "message", "explanation", "dryRunNote"),
  };
}

// --- Schedules -------------------------------------------------------------------

export interface Schedule {
  id: string;
  name: string;
  intervalMinutes?: number;
  testIds: string[];
  nextRunAt?: string;
  enabled?: boolean;
}

export function normalizeSchedules(raw: unknown): Schedule[] {
  return asArray(raw, ["schedules", "items"])
    .map((item): Schedule | null => {
      const rec = asRecord(item);
      const id = str(rec, "id", "scheduleId");
      if (!id) return null;
      return {
        id,
        name: str(rec, "name", "title") || id,
        intervalMinutes: num(rec, "intervalMinutes", "intervalMin", "everyMinutes", "interval"),
        testIds: strList(rec.testIds ?? rec.tests),
        nextRunAt: str(rec, "nextRunAt", "nextRun") || undefined,
        enabled: typeof rec.enabled === "boolean" ? rec.enabled : undefined,
      };
    })
    .filter((s): s is Schedule => s !== null);
}

// --- Analytics ---------------------------------------------------------------------

export interface Analytics {
  totalRuns: number;
  passed: number;
  failed: number;
  blocked: number;
  skipped: number;
  passRate?: number;
  flakyTests: string[];
  findings?: { total: number; open: number; quarantined: number; resolved: number };
  sessions?: { total: number; completed: number; failed: number; running: number };
  avgDurationSec?: number;
  totalDurationSec?: number;
}

export function normalizeAnalytics(raw: unknown): Analytics | null {
  const rec = asRecord(asRecord(raw).analytics ?? raw);
  const byStatus = asRecord(rec.byStatus ?? rec.counts ?? rec.statusCounts);
  const pick = (...keys: string[]) => num(rec, ...keys) ?? num(byStatus, ...keys);
  const passed = pick("passed", "pass", "passCount") ?? 0;
  const failed = pick("failed", "fail", "failCount") ?? 0;
  const blocked = pick("blocked", "blockedCount") ?? 0;
  const totalRuns =
    pick("suiteRuns", "totalRuns", "runs", "runCount", "total") ?? passed + failed + blocked;
  const recognizable =
    "suiteRuns" in rec || "testResults" in rec || "passRate" in rec || "flakyTests" in rec;
  if (!recognizable && totalRuns === 0 && passed + failed + blocked === 0 && !durationSec(rec))
    return null;
  const findings = asRecord(rec.findings);
  const sessions = asRecord(rec.sessions);
  return {
    totalRuns,
    passed,
    failed,
    blocked,
    skipped: pick("skipped", "skippedCount") ?? 0,
    passRate: num(rec, "passRate"),
    flakyTests: strList(rec.flakyTests),
    findings:
      num(findings, "total") !== undefined
        ? {
            total: num(findings, "total") ?? 0,
            open: num(findings, "open") ?? 0,
            quarantined: num(findings, "quarantined") ?? 0,
            resolved: num(findings, "resolved") ?? 0,
          }
        : undefined,
    sessions:
      num(sessions, "total") !== undefined
        ? {
            total: num(sessions, "total") ?? 0,
            completed: num(sessions, "completed") ?? 0,
            failed: num(sessions, "failed") ?? 0,
            running: num(sessions, "running") ?? 0,
          }
        : undefined,
    avgDurationSec:
      num(rec, "avgDurationSec", "averageDurationSec") ??
      (() => {
        const ms = num(rec, "avgDurationMs", "averageDurationMs");
        return ms !== undefined ? Math.round(ms / 100) / 10 : undefined;
      })(),
    totalDurationSec: num(rec, "totalDurationSec") ?? durationSec(rec),
  };
}

// --- Triage --------------------------------------------------------------------------

export interface TriageProposal {
  id: string;
  title: string;
  path: string;
  /** Full replacement file content; apply is only offered when present. */
  content?: string;
  diff?: string;
  explanation?: string;
}

export function normalizeTriage(raw: unknown): TriageProposal[] {
  const rec = asRecord(raw);
  const items = asArray(rec.proposals ?? rec.fixes ?? rec.items ?? rec.groups, ["proposals"]);
  return items
    .map((item, i): TriageProposal | null => {
      const r = asRecord(item);
      // Server groups: { key, classification, titles, proposal: {path, content, rationale} | null }
      const proposal = asRecord(r.proposal);
      const path = str(proposal, "path") || str(r, "path", "file", "filePath", "testPath");
      const diff = str(proposal, "diff", "patch") || str(r, "diff", "patch");
      const content =
        str(proposal, "content", "newContent", "yaml") || str(r, "content", "newContent", "yaml");
      const titles = strList(r.titles);
      const groupTitle =
        titles.length > 0
          ? `${str(r, "classification") ? `${str(r, "classification")}: ` : ""}${titles.join("; ")}`
          : "";
      if (!path && !diff && !content && !groupTitle) return null;
      return {
        id: str(r, "id", "key") || `proposal-${i}`,
        title: str(r, "title", "name", "summary") || groupTitle || path || "Proposed fix",
        path,
        content: content || undefined,
        diff: diff || undefined,
        explanation:
          str(proposal, "rationale", "explanation") ||
          str(r, "explanation", "reason", "description") ||
          (groupTitle && !content
            ? "No file proposal for this group (only application findings with a target URL get a regression YAML proposal)."
            : undefined),
      };
    })
    .filter((p): p is TriageProposal => p !== null);
}

// --- PR testing ------------------------------------------------------------------------

export interface PrPlan {
  checks: { title: string; steps: string[] }[];
  note: string;
  changedFiles: string[];
  diffAvailable?: boolean;
  selectedTests: { id: string; reason: string }[];
}

export function normalizePrPlan(raw: unknown): PrPlan {
  const rec = asRecord(asRecord(raw).plan ?? raw);
  const rawChecks = asArray(rec.cases ?? rec.checks ?? rec.steps ?? rec.tests ?? rec.plan, [
    "checks",
  ]);
  const checks = rawChecks
    .map((item) => {
      if (typeof item === "string") return { title: item, steps: [] };
      const r = asRecord(item);
      const kind = str(r, "kind");
      const title = str(r, "name", "title", "label", "description", "id");
      return {
        title: kind && title ? `[${kind}] ${title}` : title,
        steps: strList(r.steps),
      };
    })
    .filter((c) => c.title);
  return {
    checks,
    note: str(rec, "note", "message", "summary", "explanation"),
    changedFiles: strList(rec.changedFiles),
    diffAvailable: typeof rec.diffAvailable === "boolean" ? rec.diffAvailable : undefined,
    selectedTests: normalizeSelection({ selected: rec.selectedTests }).selected,
  };
}

export interface PrRunResult {
  summary: string;
  sessionId?: string;
  passed: number;
  failed: number;
  blocked: number;
}

export function normalizePrRun(raw: unknown, prUrl: string, previewUrl: string): PrRunResult {
  const rec = asRecord(asRecord(raw).run ?? raw);
  const run = normalizeTestRun(raw);
  const passed = run?.passed ?? 0;
  const failed = run?.failed ?? 0;
  const blocked = run?.blocked ?? 0;
  const provided = str(rec, "summary", "markdown", "report", "comment");
  const lines = (run?.results ?? []).map(
    (r) =>
      `- ${r.status === "pass" ? "✅" : r.status === "blocked" ? "⛔" : "❌"} ${r.name || r.id} (${r.status})`,
  );
  const summary =
    provided ||
    [
      `## Fharentic PR test summary`,
      ``,
      `- PR: ${prUrl}`,
      `- Preview: ${previewUrl}`,
      `- Result: ${passed} passed, ${failed} failed, ${blocked} blocked`,
      ...(lines.length > 0 ? ["", ...lines] : []),
      ``,
      `_Generated locally by Fharentic. Not posted automatically._`,
    ].join("\n");
  return {
    summary,
    passed,
    failed,
    blocked,
    sessionId: str(asRecord(rec.session), "id") || undefined,
  };
}

// --- Finding classification / reproduction ------------------------------------------------

export const CLASSIFICATIONS = [
  { value: "application", label: "Application bug" },
  { value: "test-authorship", label: "Test authorship" },
  { value: "test-setup", label: "Test setup" },
  { value: "infrastructure", label: "Infrastructure" },
] as const;

/** Server may send "application_bug" / "Application bug" / "app-bug"; fold to our values. */
export function normalizeClassification(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const folded = raw.toLowerCase().replace(/[\s_]+/g, "-");
  if (CLASSIFICATIONS.some((c) => c.value === folded)) return folded;
  if (folded.includes("authorship") || folded.includes("author")) return "test-authorship";
  if (folded.includes("setup") || folded.includes("environment")) return "test-setup";
  if (folded.includes("infra")) return "infrastructure";
  if (folded.includes("bug") || folded.includes("application") || folded.includes("app"))
    return "application";
  return "";
}

export interface FindingExtras {
  classification?: unknown;
  reproduction?: unknown;
  category?: unknown;
}

export function reproductionLabel(finding: FindingExtras): string {
  const r = finding.reproduction;
  if (r === "confirmed") return "Confirmed (reproduced in a second clean run)";
  if (r === "unconfirmed") return "Unconfirmed";
  if (r === "not-reproduced") return "Not reproduced";
  if (typeof r === "string" && r) return r;
  if (typeof r === "boolean") return r ? "Reproduced" : "Not reproduced";
  const rec = asRecord(r);
  const status = str(rec, "status", "state", "result");
  const detail = str(rec, "detail", "note", "message");
  if (status && detail) return `${status} — ${detail}`;
  if (status) return status;
  if (bool(rec, "reproduced", "confirmed")) return "Reproduced";
  return "Not recorded yet";
}
