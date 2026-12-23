import type { Finding, Session, TestCase } from "@fharentic/shared/types";

/** TestCase plus the optional link field the server is adding. */
export type LinkedTestCase = TestCase & { linkedFindingIds?: string[] };

/** Session with the real-run evidence fields (now in the shared contract). */
export type RunSession = Session;

export function runModeLabel(session: RunSession): string {
  return session.runMode === "real" ? "Real browser run" : "Simulated run";
}

export function linkedFindings(tc: LinkedTestCase, findings: Finding[]): Finding[] {
  const ids = tc.linkedFindingIds ?? [];
  return findings.filter((f) => ids.includes(f.id));
}
