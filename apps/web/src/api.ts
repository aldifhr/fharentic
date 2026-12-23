import type { KnowledgeEntry, Provider, Rule, Session, Settings } from "@fharentic/shared/types";

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { "content-type": "application/json" },
    ...init,
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export const api = {
  sessions: () => req<Session[]>("/api/sessions"),
  session: (id: string) => req<Session>(`/api/sessions/${id}`),
  createSession: (prompt: string, platform: string, mode: string, providerId?: string) =>
    req<Session>("/api/sessions", {
      method: "POST",
      body: JSON.stringify({ prompt, platform, mode, providerId }),
    }),
  providers: () => req<{ providers: Provider[]; activeProviderId: string }>("/api/providers"),
  addProvider: (p: { name: string; baseUrl: string; model: string; apiKey: string }) =>
    req<Provider>("/api/providers", { method: "POST", body: JSON.stringify(p) }),
  updateProvider: (id: string, p: Record<string, string>) =>
    req<Provider>(`/api/providers/${id}`, { method: "PUT", body: JSON.stringify(p) }),
  deleteProvider: (id: string) => req(`/api/providers/${id}`, { method: "DELETE" }),
  setActiveProvider: (providerId: string, model?: string) =>
    req("/api/providers/active", {
      method: "PUT",
      body: JSON.stringify({ providerId, model }),
    }),
  testProvider: (id: string) =>
    req<{ ok: boolean; detail: string }>(`/api/providers/${id}/test`, { method: "POST" }),
  message: (id: string, text: string) =>
    req<Session>(`/api/sessions/${id}/messages`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  settings: () => req<Settings>("/api/settings"),
  saveSettings: (s: Settings) =>
    req<Settings>("/api/settings", { method: "PUT", body: JSON.stringify(s) }),
  checklist: () => req<Record<string, boolean>>("/api/checklist"),
  saveChecklist: (c: Record<string, boolean>) =>
    req<Record<string, boolean>>("/api/checklist", {
      method: "PUT",
      body: JSON.stringify(c),
    }),
  rules: () => req<Rule[]>("/api/rules"),
  addRule: (name: string, group: string, description: string) =>
    req<Rule>("/api/rules", {
      method: "POST",
      body: JSON.stringify({ name, group, description }),
    }),
  deleteRule: (id: string) => req(`/api/rules/${id}`, { method: "DELETE" }),
  toggleRule: (id: string, enabled: boolean) =>
    req<Rule>(`/api/rules/${id}`, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  knowledge: () => req<KnowledgeEntry[]>("/api/knowledge"),
  addKnowledge: (group: string, title: string, body: string) =>
    req<KnowledgeEntry>("/api/knowledge", {
      method: "POST",
      body: JSON.stringify({ group, title, body }),
    }),
  setTestCase: (sessionId: string, tcId: string, status: string) =>
    req(`/api/sessions/${sessionId}/test-cases/${tcId}`, {
      method: "PUT",
      body: JSON.stringify({ status }),
    }),
  saveMeta: (sessionId: string, meta: { charter?: string; notes?: string; script?: string }) =>
    req<Session>(`/api/sessions/${sessionId}/meta`, {
      method: "PUT",
      body: JSON.stringify(meta),
    }),
  addFinding: (sessionId: string, f: Record<string, string>) =>
    req(`/api/sessions/${sessionId}/findings`, {
      method: "POST",
      body: JSON.stringify(f),
    }),
  setFindingStatus: (id: string, status: string) =>
    req(`/api/findings/${id}/status`, {
      method: "PUT",
      body: JSON.stringify({ status }),
    }),
};
