import type { Finding } from "@fharentic/shared/types";
import { useState } from "react";
import { api } from "../../../api";
import { useErrors } from "../../../errors";
import { TestCaseStatusIcon } from "../../pane/status";
import { type LinkedTestCase, linkedFindings } from "../../pane/types";
import { META, TC_BTN_ON } from "../styles";

export function TestCasesTab({
  id,
  testCases,
  findings,
  query,
  onOpenTestCase,
  onOpenFinding,
  load,
}: {
  id: string;
  testCases: LinkedTestCase[];
  findings: Finding[];
  query: string;
  onOpenTestCase: (id: string) => void;
  onOpenFinding: (id: string) => void;
  load: () => Promise<void>;
}) {
  const { run } = useErrors();
  const [tcFilter, setTcFilter] = useState<string>("all");
  const q = query.trim().toLowerCase();
  const visibleTestCases = testCases.filter(
    (t) => t.title.toLowerCase().includes(q) && (tcFilter === "all" || t.status === tcFilter),
  );
  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: fieldset default styles would break the chip row layout */}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter test cases">
        {[
          { id: "all", label: "All" },
          { id: "pass", label: "Passed" },
          { id: "fail", label: "Failed" },
          { id: "blocked", label: "Blocked" },
        ].map((c) => (
          <button
            type="button"
            key={c.id}
            aria-pressed={tcFilter === c.id}
            className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-[11px] text-[13px] font-medium ${
              tcFilter === c.id
                ? "border-border-strong bg-hover text-text"
                : "border-border bg-surface text-text-2"
            }`}
            onClick={() => setTcFilter(c.id)}
          >
            {c.label}{" "}
            <span>
              {c.id === "all"
                ? testCases.length
                : testCases.filter((t) => t.status === c.id).length}
            </span>
          </button>
        ))}
      </div>
      <div className="rounded-card border border-border bg-surface px-4 py-0.5">
        {visibleTestCases.length === 0 && (
          <p className={`${META} px-0.5 py-2.5`}>No test cases match.</p>
        )}
        {visibleTestCases.map((tc) => {
          const linked = linkedFindings(tc, findings);
          return (
            <div
              className="flex flex-wrap items-start gap-3 border-b border-border py-3 last:border-b-0"
              key={tc.id}
            >
              <TestCaseStatusIcon status={tc.status} />
              <span className="flex min-w-[200px] flex-1 flex-col gap-0.5">
                <button
                  type="button"
                  className="p-0 text-left text-sm font-semibold leading-[1.4] hover:underline"
                  onClick={() => onOpenTestCase(tc.id)}
                >
                  {tc.title}
                </button>
                {tc.note && (
                  <span className="line-clamp-2 text-[13px] leading-[1.45] text-text-2">
                    {tc.note}
                  </span>
                )}
                {tc.status === "fail" && linked[0] && (
                  <button
                    type="button"
                    className="p-0 text-left text-[12.5px] font-medium text-[#b3261e] hover:underline"
                    onClick={() => onOpenFinding(linked[0].id)}
                  >
                    Finding: {linked[0].title}
                  </button>
                )}
              </span>
              {/* biome-ignore lint/a11y/useSemanticElements: fieldset default styles would break the inline row layout */}
              <span className="inline-flex gap-1" role="group" aria-label={`Mark ${tc.title}`}>
                {(["pass", "fail", "blocked", "untested"] as const).map((st) => (
                  <button
                    type="button"
                    key={st}
                    aria-pressed={tc.status === st}
                    className={`rounded-[6px] border px-2 py-0.5 text-[11.5px] font-semibold ${
                      tc.status === st ? TC_BTN_ON[st] : "border-border bg-surface text-text-2"
                    }`}
                    onClick={async () => {
                      const result = await run("Could not update the test case", () =>
                        api.setTestCase(id, tc.id, st),
                      );
                      if (result.ok) await load();
                    }}
                  >
                    {st}
                  </button>
                ))}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}
