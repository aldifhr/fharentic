import { execFile } from "node:child_process";
import type {
  FeatureStatus,
  Finding,
  FindingClassification,
  TestCaseKind,
  TestRunRecord,
} from "@fharentic/shared/types";
import { globMatch, type YamlTestFile } from "./yaml-test.js";

/**
 * Pure analysis helpers: failure classification, test selection from a git
 * diff, triage grouping, PR test planning, analytics and JUnit export.
 * Heuristics are labelled as heuristics — they never claim AI judgement
 * they did not make.
 */

// --- Feature map (GET /api/features) -------------------------------------------

export const FEATURES: FeatureStatus[] = [
  {
    id: "qa-agent",
    area: "QA agent (/mo)",
    status: "partial",
    detail:
      "Brief with URL -> cases -> real Playwright run -> second-run reproduction -> findings -> knowledge from working-as-intended. Parallel agents = bounded parallel YAML runs; no hosted agent fleet.",
  },
  {
    id: "test-selection",
    area: "Test selection",
    status: "working",
    detail:
      "Local git diff mapped to YAML tests via paths/labels, reasons, full-suite fallback, dry-run.",
  },
  {
    id: "failure-classification",
    area: "Failure classification",
    status: "working",
    detail:
      "Heuristic classification from evidence (application/test-authorship/test-setup/infrastructure) with manual override.",
  },
  {
    id: "ai-triage",
    area: "AI triage",
    status: "partial",
    detail:
      "Failures grouped with a proposed YAML diff; nothing is written without explicit approval. Grouping is heuristic, not an LLM, unless a provider is configured.",
  },
  {
    id: "web-testing",
    area: "Web app testing",
    status: "working",
    detail:
      "Fharentic YAML tests, label/role locators (no XPath), re-verified locator cache with heal, parallel runs, route mocks, Chromium.",
  },
  {
    id: "mobile-testing",
    area: "Mobile testing",
    status: "not-available",
    detail:
      "Native iOS/Android needs a simulator/emulator and app builds. Web viewport emulation via target config only.",
  },
  {
    id: "regression",
    area: "Regression testing",
    status: "working",
    detail:
      "Saved YAML suites, local schedules while the server runs, run history, condition waits, step retry, quarantine.",
  },
  {
    id: "pr-testing",
    area: "PR testing",
    status: "partial",
    detail:
      "PR link + preview URL, read-only GitHub diff, planned checks run on the preview, Markdown summary. No GitHub App, no automatic posting.",
  },
  {
    id: "e2e",
    area: "End-to-end testing",
    status: "partial",
    detail:
      "YAML flows, API request steps, route mocks (500/offline), visual-diff baseline. OTP is manual; no provisioned inbox.",
  },
  {
    id: "exploratory",
    area: "Exploratory testing",
    status: "partial",
    detail:
      "Programmed exploration from a brief (safe actions only), reproduction run, honest blocked report, finding -> regression YAML via triage proposal.",
  },
  {
    id: "accessibility",
    area: "Accessibility audits",
    status: "working",
    detail:
      "axe-core WCAG 2.2 AA tags on visited states, keyboard Tab walk, accessible names; confirmed/advisory/coverage-gap separated. Not a certification.",
  },
  {
    id: "hosted-browsers",
    area: "Hosted browsers",
    status: "not-available",
    detail: "Local Chromium only; no cloud browser grid.",
  },
  {
    id: "otp-inbox",
    area: "Provisioned OTP inbox",
    status: "not-available",
    detail: "Enter OTP/TOTP manually or reuse saved auth state (authSave/authLoad).",
  },
];

// --- Classification ---------------------------------------------------------------

/**
 * Classify a finding from its evidence. Console/network/assertion evidence
 * from the app = application; locator/setup/template problems = authorship
 * or setup; browser/launch/timeout = infrastructure.
 */
export function classifyFinding(
  f: Pick<Finding, "title" | "area" | "description" | "actual" | "evidence">,
): FindingClassification {
  const hay = `${f.title} ${f.area} ${f.description} ${f.actual} ${f.evidence}`.toLowerCase();
  if (
    /chromium|browser launch|executable|timed out|timeout|econnrefused|net::err|target page failed to load|coverage gap/.test(
      hay,
    )
  )
    return "infrastructure";
  if (
    /locator not found|module .* not found|template|unknown step|invalid yaml|no saved auth|parameter/.test(
      hay,
    )
  )
    return "test-authorship";
  if (
    /authload|auth state|seed|fixture|test data|environment .* not defined|no url in the test/.test(
      hay,
    )
  )
    return "test-setup";
  return "application";
}

// --- Brief -> test cases ------------------------------------------------------------

const BRIEF_AREAS: { pattern: RegExp; title: string; kind: TestCaseKind }[] = [
  {
    pattern: /login|sign[ -]?in|auth|password/i,
    title: "Sign-in with valid and invalid credentials",
    kind: "sign-in",
  },
  {
    pattern: /checkout|cart|pay|order|voucher|discount/i,
    title: "Cart, discount and checkout totals",
    kind: "generic",
  },
  {
    pattern: /search|filter/i,
    title: "Search/filter returns matching results and an empty state",
    kind: "generic",
  },
  {
    pattern: /form|register|sign[ -]?up|input/i,
    title: "Form validation: empty, invalid and valid input",
    kind: "invalid-input",
  },
  {
    pattern: /accessib|a11y|wcag|keyboard|screen reader/i,
    title: "Accessibility: keyboard walk, names, axe WCAG 2.2 AA",
    kind: "generic",
  },
  {
    pattern: /upload|file/i,
    title: "File upload: valid file, wrong type, oversized file",
    kind: "generic",
  },
  {
    pattern: /profile|settings|account/i,
    title: "Account/settings changes persist after reload",
    kind: "generic",
  },
];

/** Legacy rows (or external data) may lack a kind: infer it from the title. */
export function inferTestCaseKind(title: string): TestCaseKind {
  const t = title.toLowerCase();
  if (/console.*network|network.*console/.test(t)) return "console-network";
  if (/main flow/.test(t)) return "main-flow";
  if (/sign-in|sign in|login/.test(t)) return "sign-in";
  if (/invalid input/.test(t)) return "invalid-input";
  if (/empty state/.test(t)) return "empty-state";
  if (/double submit/.test(t)) return "double-submit";
  return "generic";
}

/** Split a brief into test cases: main flow + one per named area + guards. */
export function briefTestCases(brief: string): { title: string; kind: TestCaseKind }[] {
  const cases: { title: string; kind: TestCaseKind }[] = [
    { title: "Main flow from the brief completes without error", kind: "main-flow" },
  ];
  for (const area of BRIEF_AREAS) {
    if (area.pattern.test(brief) && !cases.some((c) => c.title === area.title)) {
      cases.push({ title: area.title, kind: area.kind });
    }
  }
  cases.push({ title: "Invalid input shows a clear message", kind: "invalid-input" });
  cases.push({ title: "Empty state offers a next action", kind: "empty-state" });
  cases.push({ title: "Console and network stay clean during the main flow", kind: "console-network" });
  return cases.slice(0, 8);
}

// --- Test selection -------------------------------------------------------------------

interface SelectionEntry {
  testId: string;
  path: string;
  reasons: string[];
}
export interface SelectionResult {
  changedFiles: string[];
  selected: SelectionEntry[];
  skipped: string[];
  fallbackFull: boolean;
  dryRun: boolean;
  note: string;
}

/** Changed file paths from unified diff text. */
export function changedFilesFromDiff(diffText: string): string[] {
  const files = new Set<string>();
  for (const line of diffText.split("\n")) {
    const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/) ?? line.match(/^\+\+\+ b\/(.+)$/);
    if (m) files.add((m[2] ?? m[1] ?? "").trim());
  }
  return [...files].filter((f) => f && f !== "/dev/null");
}

/** `git diff --name-only HEAD` (plus staged/unstaged) in a local repo. */
export function gitChangedFiles(repoPath: string): Promise<string[]> {
  const run = (args: string[]) =>
    new Promise<string>((resolvePromise) => {
      execFile("git", args, { cwd: repoPath, timeout: 15_000 }, (err, stdout) =>
        resolvePromise(err ? "" : stdout),
      );
    });
  return Promise.all([
    run(["diff", "--name-only", "HEAD"]),
    run(["diff", "--name-only", "--cached"]),
    run(["ls-files", "--others", "--exclude-standard"]),
  ]).then((parts) => [
    ...new Set(
      parts.flatMap((p) =>
        p
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ),
  ]);
}

/**
 * Map changed files to tests: a test's `paths:` globs match changed files,
 * or a label equals a changed file's top-level area. No mapping at all (or
 * a config/schema change) falls back to the full suite — never to nothing.
 */
export function selectTests(
  tests: YamlTestFile[],
  changedFiles: string[],
  dryRun: boolean,
): SelectionResult {
  const globalChange = changedFiles.some((f) =>
    /(^|\/)(fharentic\.config\.yaml|package\.json|.*\.schema\.json)$/.test(f),
  );
  const selected: SelectionEntry[] = [];
  for (const test of tests) {
    const reasons: string[] = [];
    for (const file of changedFiles) {
      for (const pattern of test.paths) {
        if (globMatch(pattern, file) || file.startsWith(pattern.replace(/\/?$/, "/")))
          reasons.push(`${file} matches paths: ${pattern}`);
      }
      const area = file.split("/")[0] ?? "";
      if (area && test.labels.includes(area)) reasons.push(`${file} is in labelled area "${area}"`);
      if (file === test.path) reasons.push("the test file itself changed");
    }
    if (reasons.length)
      selected.push({ testId: test.id, path: test.path, reasons: [...new Set(reasons)] });
  }
  const fallbackFull = globalChange || (changedFiles.length > 0 && selected.length === 0);
  const finalSelected = fallbackFull
    ? tests.map((t) => ({
        testId: t.id,
        path: t.path,
        reasons: [
          globalChange
            ? "global config/schema change: full suite"
            : "no test mapped to the diff: full-suite fallback",
        ],
      }))
    : selected;
  const selectedIds = new Set(finalSelected.map((s) => s.testId));
  return {
    changedFiles,
    selected: finalSelected,
    skipped: tests.filter((t) => !selectedIds.has(t.id)).map((t) => t.id),
    fallbackFull,
    dryRun,
    note: dryRun
      ? "dry-run: selection only, nothing was run"
      : fallbackFull
        ? "full suite selected (see reasons)"
        : `${finalSelected.length} test(s) selected from ${changedFiles.length} changed file(s)`,
  };
}

// --- Triage -----------------------------------------------------------------------------

export interface TriageGroup {
  key: string;
  classification: FindingClassification;
  findingIds: string[];
  titles: string[];
  proposal: { path: string; content: string; rationale: string } | null;
}

/**
 * Group open findings by classification + area and propose a regression
 * YAML for application findings. Proposals are text only; applying one
 * needs POST /api/triage/apply with approved: true.
 */
export function triageFindings(
  findings: (Finding & { sessionId: string })[],
  targetUrl: string | null,
): TriageGroup[] {
  const groups = new Map<string, TriageGroup>();
  for (const f of findings) {
    if (f.status !== "open") continue;
    const classification = f.classification ?? classifyFinding(f);
    const key = `${classification}:${f.area}`;
    const group = groups.get(key) ?? {
      key,
      classification,
      findingIds: [],
      titles: [],
      proposal: null,
    };
    group.findingIds.push(f.id);
    group.titles.push(f.title);
    if (!group.proposal && classification === "application" && targetUrl) {
      const slug =
        f.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")
          .slice(0, 48) || "regression";
      group.proposal = {
        path: `tests/regression-${slug}.test.yaml`,
        rationale: `Regression test for "${f.title}" — review the steps before applying; the assertion is a placeholder for the expected behaviour.`,
        content: [
          "fileType: fharentic/test/v1",
          `id: regression-${slug}`,
          `url: ${targetUrl}`,
          `description: "Regression: ${f.title.replace(/"/g, "'")}"`,
          "labels: [regression]",
          "steps:",
          `  - assert: ${JSON.stringify(f.expected || "expected behaviour holds")}`,
          "",
        ].join("\n"),
      };
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

// --- PR planning --------------------------------------------------------------------------

export interface PrPlan {
  prUrl: string;
  previewUrl: string;
  changedFiles: string[];
  diffAvailable: boolean;
  diffError?: string;
  cases: { kind: string; title: string; steps: string[] }[];
}

/** Parse owner/repo/number from a GitHub PR URL. */
function parsePrUrl(prUrl: string): { owner: string; repo: string; number: number } | null {
  const m = prUrl.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!m) return null;
  return { owner: m[1] as string, repo: m[2] as string, number: Number(m[3]) };
}

/** Read-only PR file list from the public GitHub API (no token). */
export async function fetchPrChangedFiles(
  prUrl: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ files: string[]; error?: string }> {
  const parsed = parsePrUrl(prUrl);
  if (!parsed)
    return {
      files: [],
      error: "not a GitHub pull request URL (github.com/<owner>/<repo>/pull/<n>)",
    };
  try {
    const res = await fetchFn(
      `https://api.github.com/repos/${parsed.owner}/${parsed.repo}/pulls/${parsed.number}/files?per_page=100`,
      { headers: { accept: "application/vnd.github+json", "user-agent": "fharentic-local" } },
    );
    if (!res.ok) {
      return {
        files: [],
        error: `GitHub API returned ${res.status} (private repo or rate limit; no token is configured)`,
      };
    }
    const data = (await res.json()) as { filename?: string }[];
    return { files: data.map((d) => d.filename ?? "").filter(Boolean) };
  } catch (e) {
    return {
      files: [],
      error: `GitHub API unreachable: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

export function planPrCases(changedFiles: string[], previewUrl: string): PrPlan["cases"] {
  const areas = [...new Set(changedFiles.map((f) => f.split("/").slice(0, 2).join("/")))].slice(
    0,
    5,
  );
  const scope = areas.length ? areas.join(", ") : "the changed area (diff unavailable)";
  return [
    {
      kind: "happy",
      title: `Happy path in ${scope} on the preview`,
      steps: [
        `Open ${previewUrl}`,
        "Complete the main flow touched by the PR",
        "Check the expected result is shown",
      ],
    },
    {
      kind: "error",
      title: "Error path: invalid input / failed request is handled",
      steps: [
        "Submit invalid or empty input",
        "Check a clear error message, no crash, no console error",
      ],
    },
    {
      kind: "edge",
      title: "Edge cases: empty state, boundary values, double submit",
      steps: [
        "Empty state offers a next action",
        "Boundary values behave",
        "Double submit does not duplicate",
      ],
    },
    {
      kind: "adjacent",
      title: "Adjacent flows still work (regression)",
      steps: [
        "Run the saved YAML tests mapped to the changed files",
        "Check navigation to and from the changed area",
      ],
    },
    {
      kind: "visual",
      title: "Visual check of changed screens",
      steps: [
        "Screenshot the changed screens at desktop and mobile widths",
        "Compare with the visual baseline where one exists",
      ],
    },
    {
      kind: "performance",
      title: "Performance smoke: page loads and responds",
      steps: ["Measure load of the preview", "Check no request takes over 5s or returns 5xx"],
    },
  ];
}

// --- Analytics + JUnit ----------------------------------------------------------------------

export function analytics(input: {
  testRuns: TestRunRecord[];
  findings: Finding[];
  sessions: { status: string }[];
}) {
  const results = input.testRuns.flatMap((r) => r.results);
  const byStatus = (status: string) => results.filter((r) => r.status === status).length;
  const flaky = new Map<string, Set<string>>();
  for (const r of results) {
    if (!flaky.has(r.testId)) flaky.set(r.testId, new Set());
    flaky.get(r.testId)?.add(r.status);
  }
  return {
    suiteRuns: input.testRuns.length,
    testResults: results.length,
    passed: byStatus("passed"),
    failed: byStatus("failed"),
    blocked: byStatus("blocked"),
    skipped: byStatus("skipped"),
    passRate: results.length ? byStatus("passed") / results.length : null,
    flakyTests: [...flaky.entries()]
      .filter(([, s]) => s.has("passed") && s.has("failed"))
      .map(([testId]) => testId),
    findings: {
      total: input.findings.length,
      open: input.findings.filter((f) => f.status === "open").length,
      quarantined: input.findings.filter((f) => f.status === "quarantined").length,
      resolved: input.findings.filter((f) => f.status === "resolved").length,
      byClassification: Object.fromEntries(
        (["application", "test-authorship", "test-setup", "infrastructure"] as const).map((c) => [
          c,
          input.findings.filter((f) => (f.classification ?? classifyFinding(f)) === c).length,
        ]),
      ),
      byCategory: Object.fromEntries(
        [...new Set(input.findings.map((f) => f.category ?? "functional"))].map((c) => [
          c,
          input.findings.filter((f) => (f.category ?? "functional") === c).length,
        ]),
      ),
    },
    sessions: {
      total: input.sessions.length,
      completed: input.sessions.filter((s) => s.status === "completed").length,
      failed: input.sessions.filter((s) => s.status === "failed").length,
      running: input.sessions.filter((s) => s.status === "running").length,
    },
  };
}

const xmlEscape = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function junitXml(run: TestRunRecord): string {
  const failures = run.results.filter((r) => r.status === "failed").length;
  const skipped = run.results.filter(
    (r) => r.status === "skipped" || r.status === "blocked",
  ).length;
  const cases = run.results
    .map((r) => {
      const attrs = `classname="fharentic" name="${xmlEscape(r.testId)}" time="${(r.durationMs / 1000).toFixed(3)}"`;
      if (r.status === "passed") return `  <testcase ${attrs}/>`;
      if (r.status === "skipped" || r.status === "blocked")
        return `  <testcase ${attrs}>\n    <skipped message="${xmlEscape(r.error ?? r.status)}"/>\n  </testcase>`;
      const detail = r.steps
        .filter((s) => s.status === "failed" || s.status === "soft-failed")
        .map((s) => `${s.label}: ${s.detail}`)
        .join("\n");
      return `  <testcase ${attrs}>\n    <failure message="${xmlEscape(r.error ?? "failed")}">${xmlEscape(detail || r.error || "failed")}</failure>\n  </testcase>`;
    })
    .join("\n");
  const totalSec = (run.results.reduce((sum, r) => sum + r.durationMs, 0) / 1000).toFixed(3);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<testsuites tests="${run.results.length}" failures="${failures}" skipped="${skipped}" time="${totalSec}">`,
    `<testsuite name="fharentic" tests="${run.results.length}" failures="${failures}" skipped="${skipped}" time="${totalSec}" timestamp="${xmlEscape(run.startedAt)}">`,
    cases,
    `</testsuite>`,
    `</testsuites>`,
    "",
  ].join("\n");
}
