export type Platform = "Web" | "iOS" | "Android" | "macOS";
export type SessionStatus = "running" | "completed" | "failed";
export type Severity = "critical" | "high" | "medium" | "low";
export type StepStatus = "pending" | "running" | "done" | "failed";
/** Tool an agent step ran (real Playwright run, or the labelled simulation). */
export type StepTool =
  "navigate" | "type" | "click" | "assert" | "wait" | "scroll" | "screenshot" | "select" | "check";
/** "real" = Playwright Chromium against a URL from the brief; "simulated" = no URL, timer only. */
export type RunMode = "real" | "simulated";

/** One browser console entry captured during a real run. */
export interface ConsoleLog {
  id: string;
  at: string;
  level: string;
  text: string;
  /** Milliseconds from run start; seek the preview video to offsetMs / 1000. */
  offsetMs: number;
}
/** One network request/response captured during a real run (no headers/body/cookies). */
export interface NetworkLog {
  id: string;
  at: string;
  method: string;
  url: string;
  status: number | null;
  durationMs: number;
  offsetMs: number;
}

export interface Step {
  id: string;
  label: string;
  detail: string;
  status: StepStatus;
  at: string | null;
  /** Human-readable action, e.g. "Type into Email", "Click Sign In". Equals label. */
  action?: string;
  tool?: StepTool;
  /** Element or URL the action targeted, e.g. "input[type=email] (Email field)". */
  target?: string;
  /** Value typed by the step. Sensitive values are always stored masked ("••••••••"). */
  value?: string;
  /** Observation recorded after the step ran. */
  result?: string;
  /** Milliseconds from run start (video seek position for real runs). */
  offsetMs?: number;
  /** True when this step failed or produced console/network error evidence. */
  problem?: boolean;
}
export interface Finding {
  id: string;
  title: string;
  severity: Severity;
  area: string;
  description: string;
  repro: string;
  expected: string;
  actual: string;
  evidence: string;
  status: "open" | "quarantined" | "resolved";
  /** Failure classification (heuristic at creation, manual override wins). */
  classification?: FindingClassification;
  /** Second clean run verdict for functional findings. */
  reproduction?: "confirmed" | "unconfirmed" | "not-reproduced";
  /** Finding family: functional, accessibility confirmed/advisory/coverage-gap, … */
  category?: string;
}
export type FindingClassification =
  "application" | "test-authorship" | "test-setup" | "infrastructure";

/** One row of GET /api/features (the honest feature map). */
export interface FeatureStatus {
  id: string;
  area: string;
  status: "working" | "partial" | "not-available";
  detail: string;
}
/** One YAML test as listed by GET /api/tests. */
export interface YamlTestSummary {
  id: string;
  path: string;
  description: string;
  labels: string[];
  url: string | null;
  quarantined: boolean;
  error?: string;
}
export interface YamlStepResult {
  index: number;
  action: string;
  label: string;
  status: "passed" | "failed" | "skipped" | "soft-failed";
  detail: string;
  durationMs: number;
  screenshot?: string;
}
export interface YamlTestResult {
  testId: string;
  path: string;
  status: "passed" | "failed" | "blocked" | "skipped";
  durationMs: number;
  steps: YamlStepResult[];
  activity: string[];
  consoleErrors: string[];
  networkErrors: string[];
  findings: Finding[];
  video?: string | null;
  error?: string;
}
/** One persisted suite run (GET /api/test-runs). */
export interface TestRunRecord {
  id: string;
  startedAt: string;
  finishedAt: string;
  status: "passed" | "failed" | "blocked";
  target: string | null;
  results: YamlTestResult[];
}
export interface Schedule {
  id: string;
  name: string;
  intervalMinutes: number;
  testIds: string[];
  enabled: boolean;
  createdAt: string;
  lastRunAt: string | null;
  nextRunAt: string | null;
}
export type TestCaseKind =
  | "main-flow"
  | "sign-in"
  | "invalid-input"
  | "empty-state"
  | "double-submit"
  | "console-network"
  | "generic";
export interface TestCase {
  id: string;
  title: string;
  status: "untested" | "pass" | "fail" | "blocked";
  note: string;
  /** What the case exercises; status logic keys off this, never the title. */
  kind?: TestCaseKind;
  /** Findings this test case is linked to (e.g. the bug that failed it). */
  linkedFindingIds?: string[];
}
export interface Message {
  id: string;
  role: "user" | "agent";
  text: string;
  at: string;
}
export interface Session {
  id: string;
  title: string;
  prompt: string;
  platform: Platform;
  mode: string;
  status: SessionStatus;
  simulated: boolean;
  providerName: string;
  model: string;
  seed?: boolean;
  /** Workspace (project) this session belongs to. */
  workspace?: string;
  createdAt: string;
  updatedAt: string;
  durationSec: number;
  charter: string;
  notes: string;
  script: string;
  steps: Step[];
  testCases: TestCase[];
  findings: Finding[];
  messages: Message[];
  summary: string;
  /** URL extracted from the brief for a real run; absent for simulated runs. */
  targetUrl?: string;
  runMode?: RunMode;
  /** Preview video of the latest real run; url is /api/sessions/<id>/video. */
  video?: { url: string; durationSec: number } | null;
  consoleLogs?: ConsoleLog[];
  networkLogs?: NetworkLog[];
}
export interface Rule {
  id: string;
  name: string;
  group: string;
  description: string;
  enabled: boolean;
}
export interface KnowledgeEntry {
  id: string;
  group: "Product" | "Engineering";
  title: string;
  body: string;
}
export interface Settings {
  name: string;
  email: string;
  /** Name of the active workspace (project). */
  workspace: string;
  role: string;
  /** Every known workspace; `workspace` is the active one. */
  workspaces?: string[];
}
/** GET/PUT /api/workspaces payload. */
export interface WorkspaceList {
  workspaces: string[];
  current: string;
}
export interface Provider {
  id: string;
  kind: "simulated" | "custom" | "cli";
  name: string;
  baseUrl: string;
  model: string;
  command: string;
  apiKeySet: boolean;
  installed: boolean | null;
  builtin: boolean;
}
export interface Db {
  providers: Provider[];
  activeProviderId: string;
  sessions: Session[];
  rules: Rule[];
  knowledge: KnowledgeEntry[];
  settings: Settings;
  checklist: Record<string, boolean>;
  /** Persisted YAML suite runs (newest first). Optional for legacy imports. */
  testRuns?: TestRunRecord[];
  schedules?: Schedule[];
  /** YAML test ids quarantined via PUT /api/tests/:id/quarantine. */
  quarantinedTestIds?: string[];
}
