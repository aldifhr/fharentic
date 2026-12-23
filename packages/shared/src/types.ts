export type Platform = "Web" | "iOS" | "Android" | "macOS";
export type SessionStatus = "running" | "completed" | "failed";
export type Severity = "critical" | "high" | "medium" | "low";
export type StepStatus = "pending" | "running" | "done" | "failed";

export interface Step {
  id: string;
  label: string;
  detail: string;
  status: StepStatus;
  at: string | null;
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
}
export interface TestCase {
  id: string;
  title: string;
  status: "untested" | "pass" | "fail" | "blocked";
  note: string;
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
  workspace: string;
  role: string;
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
}
