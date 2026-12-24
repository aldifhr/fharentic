import type {
  KnowledgeEntry,
  Provider,
  Rule,
  Session,
  Settings,
} from "@fharentic/shared/types";
import {
  type Analytics,
  type FeatureInfo,
  normalizeAnalytics,
  normalizeFeatures,
  normalizePrPlan,
  normalizePrRun,
  normalizeSchedules,
  normalizeSelection,
  normalizeTestRun,
  normalizeTestRuns,
  normalizeTestSuite,
  normalizeTriage,
  type PrPlan,
  type PrRunResult,
  type Schedule,
  type SelectionResult,
  type TestRun,
  type TestSuite,
  type TriageProposal,
} from "./features";
import {
  ModelsResponseSchema,
  ProvidersResponseSchema,
  SettingsSchema,
  WorkspaceListSchema,
} from "./schemas";

/**
 * Every request — including DELETE and body-less POSTs — carries
 * `content-type: application/json`: the server rejects mutations without it
 * (CSRF guard), so this header must never be dropped or overridden by callers.
 * Ids interpolated into paths are always encodeURIComponent'd.
 */
async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { ...init?.headers, "content-type": "application/json" },
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

const enc = encodeURIComponent;

export const api = {
  sessions: (signal?: AbortSignal) => req<Session[]>("/api/sessions", { signal }),
  session: (id: string, signal?: AbortSignal) =>
    req<Session>(`/api/sessions/${enc(id)}`, { signal }),
  sessionScreenshotUrl: (id: string, stepId?: string) =>
    `/api/sessions/${enc(id)}/screenshot${stepId ? `?step=${enc(stepId)}` : ""}`,
  createSession: (prompt: string, platform: string, mode: string, providerId?: string, model?: string) =>
    req<Session>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ prompt, platform, mode, providerId, model }),
    }),
  deleteSession: (id: string) => req(`/api/sessions/${enc(id)}`, { method: "DELETE" }),
  rerunWithCredentials: (id: string, credentials: { username?: string; password: string }) =>
    req(`/api/sessions/${enc(id)}/credentials`, {
      method: "POST",
      body: JSON.stringify(credentials),
    }),
  workspaces: async (signal?: AbortSignal) =>
    WorkspaceListSchema.parse(await req("/api/workspaces", { signal })),
  createWorkspace: async (name: string) =>
    WorkspaceListSchema.parse(
      await req("/api/workspaces", { method: "POST", body: JSON.stringify({ name }) }),
    ),
  switchWorkspace: async (name: string) =>
    WorkspaceListSchema.parse(
      await req("/api/workspaces/active", {
        method: "PUT",
        body: JSON.stringify({ name }),
      }),
    ),
  deleteWorkspace: async (name: string) =>
    WorkspaceListSchema.parse(
      await req(`/api/workspaces/${enc(name)}`, { method: "DELETE" }),
    ),
  providers: async (signal?: AbortSignal) =>
    ProvidersResponseSchema.parse(await req("/api/providers", { signal })),
  providerModels: async (id: string, signal?: AbortSignal) =>
    ModelsResponseSchema.parse(await req(`/api/providers/${enc(id)}/models`, { signal })),
  addProvider: (p: { name: string; baseUrl: string; model: string; apiKey: string }) =>
    req<Provider>("/api/providers", { method: "POST", body: JSON.stringify(p) }),
  updateProvider: (id: string, p: Record<string, string>) =>
    req<Provider>(`/api/providers/${enc(id)}`, { method: "PUT", body: JSON.stringify(p) }),
  deleteProvider: (id: string) => req(`/api/providers/${enc(id)}`, { method: "DELETE" }),
  setActiveProvider: (providerId: string, model?: string) =>
    req("/api/providers/active", {
      method: "PUT",
      body: JSON.stringify({ providerId, model }),
    }),
  testProvider: (id: string) =>
    req<{ ok: boolean; detail: string }>(`/api/providers/${enc(id)}/test`, { method: "POST" }),
  message: (id: string, text: string) =>
    req<Session>(`/api/sessions/${enc(id)}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  settings: async (signal?: AbortSignal) =>
    SettingsSchema.parse(await req("/api/settings", { signal })),
  saveSettings: async (s: Settings) =>
    SettingsSchema.parse(await req("/api/settings", { method: "PUT", body: JSON.stringify(s) })),
  checklist: (signal?: AbortSignal) => req<Record<string, boolean>>("/api/checklist", { signal }),
  saveChecklist: (c: Record<string, boolean>) =>
    req<Record<string, boolean>>("/api/checklist", {
      method: "PUT",
      body: JSON.stringify(c),
    }),
  rules: (signal?: AbortSignal) => req<Rule[]>("/api/rules", { signal }),
  addRule: (name: string, group: string, description: string) =>
    req<Rule>("/api/rules", {
      method: "POST",
      body: JSON.stringify({ name, group, description }),
    }),
  deleteRule: (id: string) => req(`/api/rules/${enc(id)}`, { method: "DELETE" }),
  toggleRule: (id: string, enabled: boolean) =>
    req<Rule>(`/api/rules/${enc(id)}`, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  knowledge: (signal?: AbortSignal) => req<KnowledgeEntry[]>("/api/knowledge", { signal }),
  addKnowledge: (group: string, title: string, body: string) =>
    req<KnowledgeEntry>("/api/knowledge", {
      method: "POST",
      body: JSON.stringify({ group, title, body }),
    }),
  setTestCase: (sessionId: string, tcId: string, status: string) =>
    req(`/api/sessions/${enc(sessionId)}/test-cases/${enc(tcId)}`, {
      method: "PUT",
      body: JSON.stringify({ status }),
    }),
  saveMeta: (sessionId: string, meta: { charter?: string; notes?: string; script?: string }) =>
    req<Session>(`/api/sessions/${enc(sessionId)}/meta`, {
      method: "PUT",
      body: JSON.stringify(meta),
    }),
  addFinding: (sessionId: string, f: Record<string, string>) =>
    req(`/api/sessions/${enc(sessionId)}/findings`, {
      method: "POST",
      body: JSON.stringify(f),
    }),
  setFindingStatus: (id: string, status: string) =>
    req(`/api/findings/${enc(id)}/status`, {
      method: "PUT",
      body: JSON.stringify({ status }),
    }),
  /** Download URL for the Markdown report (id encoded like every other path). */
  reportUrl: (id: string) => `/api/sessions/${enc(id)}/report.md`,

  // --- Clone features (paths per contract; payloads normalized in features.ts).
  // A 404 here means the endpoint is not ready yet and surfaces via the banner.
  features: async (signal?: AbortSignal): Promise<FeatureInfo[] | null> =>
    normalizeFeatures(await req<unknown>("/api/features", { signal })),
  tests: async (signal?: AbortSignal): Promise<TestSuite> =>
    normalizeTestSuite(await req<unknown>("/api/tests", { signal })),
  runTests: async (ids: string[], target?: string): Promise<TestRun | null> =>
    normalizeTestRun(
      await req<unknown>("/api/tests/run", {
        method: "POST",
        body: JSON.stringify(target?.trim() ? { ids, target: target.trim() } : { ids }),
      }),
    ),
  testRuns: async (signal?: AbortSignal): Promise<TestRun[]> =>
    normalizeTestRuns(await req<unknown>("/api/test-runs", { signal })),
  testSelection: async (repoPath: string, diffText: string): Promise<SelectionResult> =>
    normalizeSelection(
      await req<unknown>("/api/test-selection", {
        method: "POST",
        // Explicit dry-run: selection only, never executes. Empty fields are
        // omitted so the server falls back to the project repo diff.
        body: JSON.stringify({
          ...(repoPath.trim() ? { repoPath: repoPath.trim() } : {}),
          ...(diffText.trim() ? { diffText } : {}),
          dryRun: true,
        }),
      }),
    ),
  setClassification: (id: string, classification: string) =>
    req(`/api/findings/${enc(id)}/classification`, {
      method: "PUT",
      body: JSON.stringify({ classification }),
    }),
  triage: async (sessionId: string): Promise<TriageProposal[]> =>
    normalizeTriage(
      await req<unknown>("/api/triage", {
        method: "POST",
        body: JSON.stringify({ sessionId }),
      }),
    ),
  triageApply: (path: string, content: string) =>
    req("/api/triage/apply", {
      method: "POST",
      body: JSON.stringify({ path, content, approved: true }),
    }),
  setTestQuarantine: (id: string, quarantined: boolean) =>
    req(`/api/tests/${enc(id)}/quarantine`, {
      method: "PUT",
      body: JSON.stringify({ quarantined }),
    }),
  schedules: async (signal?: AbortSignal): Promise<Schedule[]> =>
    normalizeSchedules(await req<unknown>("/api/schedules", { signal })),
  addSchedule: (schedule: {
    name: string;
    intervalMinutes: number;
    testIds: string[];
    enabled?: boolean;
  }) => req("/api/schedules", { method: "POST", body: JSON.stringify(schedule) }),
  deleteSchedule: (id: string) => req(`/api/schedules/${enc(id)}`, { method: "DELETE" }),
  workingAsIntended: (id: string, note?: string) =>
    req(`/api/findings/${enc(id)}/working-as-intended`, {
      method: "POST",
      body: JSON.stringify(note?.trim() ? { note: note.trim() } : {}),
    }),
  prPlan: async (prUrl: string, previewUrl: string): Promise<PrPlan> =>
    normalizePrPlan(
      await req<unknown>("/api/pr-plan", {
        method: "POST",
        body: JSON.stringify({ prUrl, previewUrl }),
      }),
    ),
  prRun: async (prUrl: string, previewUrl: string): Promise<PrRunResult> =>
    normalizePrRun(
      await req<unknown>("/api/pr-run", {
        method: "POST",
        body: JSON.stringify({ prUrl, previewUrl }),
      }),
      prUrl,
      previewUrl,
    ),
  analytics: async (signal?: AbortSignal): Promise<Analytics | null> =>
    normalizeAnalytics(await req<unknown>("/api/analytics", { signal })),
  testRunJunitUrl: (id: string) => `/api/test-runs/${enc(id)}/junit`,
  testRunJsonUrl: (id: string) => `/api/test-runs/${enc(id)}/json`,
};
