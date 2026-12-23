import type { Session } from "@fharentic/shared/types";

/** Pure UI logic, kept out of App.tsx so it can be unit-tested. */

export const CHECKLIST = [
  { id: "workspace", title: "Name your workspace", desc: "Shown in the sidebar and on reports." },
  {
    id: "rules",
    title: "Add your first testing rules",
    desc: "Guardrails the agent follows in every session.",
  },
  {
    id: "knowledge",
    title: "Teach it your product",
    desc: "Product and engineering notes the agent reads first.",
  },
  {
    id: "session",
    title: "Run your first session",
    desc: "Describe what to test in plain language.",
  },
  { id: "report", title: "Review a report", desc: "Findings grouped by severity, ready to share." },
];

export type ChecklistState = Record<string, boolean>;

/** Toggle one checklist item without mutating the previous state. */
export function toggleChecklist(state: ChecklistState, id: string): ChecklistState {
  return { ...state, [id]: !state[id] };
}

export function checklistProgress(state: ChecklistState): {
  done: number;
  total: number;
} {
  return {
    done: CHECKLIST.filter((item) => state[item.id]).length,
    total: CHECKLIST.length,
  };
}

export function timeAgo(iso: string, nowMs: number = Date.now()): string {
  const s = Math.max(1, Math.round((nowMs - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

export function duration(sec: number): string {
  if (!sec) return "—";
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

export function clock(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Headline numbers shown on the report view. */
export function reportStats(session: Session): {
  findings: number;
  criticalHigh: number;
  testsPassed: number;
  testsTotal: number;
} {
  const bySev = (sev: string) => session.findings.filter((f) => f.severity === sev).length;
  return {
    findings: session.findings.length,
    criticalHigh: bySev("critical") + bySev("high"),
    testsPassed: session.testCases.filter((t) => t.status === "pass").length,
    testsTotal: session.testCases.length,
  };
}
