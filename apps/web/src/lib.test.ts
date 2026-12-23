import type { Session } from "@fharentic/shared/types";
import { describe, expect, it } from "vitest";
import { checklistProgress, duration, reportStats, timeAgo, toggleChecklist } from "./lib";

describe("checklist state", () => {
  it("toggles without mutating the previous state", () => {
    const before = { workspace: true };
    const after = toggleChecklist(before, "rules");
    expect(after).toEqual({ workspace: true, rules: true });
    expect(before).toEqual({ workspace: true });
    expect(toggleChecklist(after, "workspace")).toEqual({
      workspace: false,
      rules: true,
    });
  });

  it("counts progress over the known checklist items only", () => {
    expect(checklistProgress({})).toEqual({ done: 0, total: 5 });
    expect(checklistProgress({ workspace: true, report: true, unknown: true })).toEqual({
      done: 2,
      total: 5,
    });
  });
});

describe("formatting", () => {
  it("timeAgo buckets seconds, minutes, hours, days", () => {
    const now = new Date("2026-12-23T12:00:00Z").getTime();
    expect(timeAgo("2026-12-23T11:59:30Z", now)).toBe("30s ago");
    expect(timeAgo("2026-12-23T11:30:00Z", now)).toBe("30m ago");
    expect(timeAgo("2026-12-23T09:00:00Z", now)).toBe("3h ago");
    expect(timeAgo("2026-12-20T12:00:00Z", now)).toBe("3d ago");
  });

  it("duration renders dash, seconds and minutes", () => {
    expect(duration(0)).toBe("—");
    expect(duration(45)).toBe("45s");
    expect(duration(125)).toBe("2m 5s");
  });
});

describe("report stats", () => {
  it("counts findings, critical+high and passed tests", () => {
    const session = {
      findings: [{ severity: "critical" }, { severity: "high" }, { severity: "low" }],
      testCases: [{ status: "pass" }, { status: "fail" }, { status: "pass" }],
    } as unknown as Session;
    expect(reportStats(session)).toEqual({
      findings: 3,
      criticalHigh: 2,
      testsPassed: 2,
      testsTotal: 3,
    });
  });
});
