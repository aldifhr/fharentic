import type { Finding } from "@fharentic/shared/types";
import { Search } from "lucide-react";
import { useState } from "react";
import type { ToolStep } from "../../components/StepRow";
import { SeverityPill } from "../../components/status";
import { DetailMeta } from "./DetailMeta";
import { EvidencePanel } from "./EvidencePanel";
import { TestCaseStatusPill } from "./status";
import {
  FINDING_ROW,
  FINDING_ROW_TITLE,
  META,
  PANE_DETAIL,
  PANE_DETAIL_TITLE,
  PANE_PROSE,
  PANE_SECTION,
  RESULT_P,
  SEARCH_BOX,
  SEARCH_INPUT,
} from "./styles";
import { type LinkedTestCase, linkedFindings, type RunSession } from "./types";

export function TestCaseDetail({
  session,
  steps,
  testCase,
  findings,
  index,
  total,
  onPrev,
  onNext,
  onOpenFinding,
}: {
  session: RunSession;
  steps: ToolStep[];
  testCase: LinkedTestCase;
  findings: Finding[];
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenFinding: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const linked = linkedFindings(testCase, findings).filter((f) =>
    f.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const first = linked[0];
  return (
    <div className={PANE_DETAIL}>
      <DetailMeta
        left={<TestCaseStatusPill status={testCase.status} />}
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className={PANE_DETAIL_TITLE}>{testCase.title}</h2>
      <p className={PANE_PROSE}>{testCase.note || "No description recorded for this test case."}</p>
      <h3 className={PANE_SECTION}>Result</h3>
      {first ? (
        <div className="grid grid-cols-2 gap-4 max-[760px]:grid-cols-1">
          <div>
            <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
              Expected
            </span>
            <p className={RESULT_P}>{first.expected || "—"}</p>
          </div>
          <div>
            <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
              Actual
            </span>
            <p className={RESULT_P}>{first.actual || "—"}</p>
          </div>
        </div>
      ) : (
        <p className={PANE_PROSE}>
          {testCase.status === "pass"
            ? "Passed — no linked finding, so no expected/actual pair was recorded."
            : "No linked finding yet, so no expected/actual pair was recorded."}
        </p>
      )}
      <h3 className={PANE_SECTION}>Steps</h3>
      <ol className="m-0 pl-[22px] text-sm leading-[1.9] text-text-2">
        {steps.map((s) => (
          <li key={s.id}>{s.action ?? s.label}</li>
        ))}
      </ol>
      <h3 className={PANE_SECTION}>Evidence</h3>
      <EvidencePanel session={session} steps={steps} />
      <h3 className={PANE_SECTION}>Findings</h3>
      <div className={SEARCH_BOX}>
        <Search size={15} strokeWidth={1.5} />
        <input
          className={SEARCH_INPUT}
          placeholder="Search linked findings…"
          value={query}
          aria-label="Search linked findings"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {linked.length === 0 ? (
        <p className={`${META} px-0.5 py-2.5`}>No findings linked to this test case.</p>
      ) : (
        linked.map((f) => (
          <button
            type="button"
            key={f.id}
            className={FINDING_ROW}
            onClick={() => onOpenFinding(f.id)}
          >
            <SeverityPill severity={f.severity} />
            <span className={FINDING_ROW_TITLE}>{f.title}</span>
            <span className={META}>
              {f.area} · {f.status}
            </span>
          </button>
        ))
      )}
    </div>
  );
}
