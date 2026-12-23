import type { Session } from "@fharentic/shared/types";
import { Plus, Search } from "lucide-react";
import { useState } from "react";
import { api } from "../../api";
import type { ToolStep } from "../../components/StepRow";
import { TabList } from "../../components/TabList";
import { useErrors } from "../../errors";
import {
  AgentDetail,
  DetailTabChip,
  FindingDetail,
  type LinkedTestCase,
  TestCaseDetail,
} from "../pane";
import { AgentsTab } from "./panel/AgentsTab";
import { DetailsTab } from "./panel/DetailsTab";
import { FindingsTab } from "./panel/FindingsTab";
import { TestCasesTab } from "./panel/TestCasesTab";
import { ICON_BTN } from "./styles";

type PaneTab = "agents" | "testcases" | "findings" | "details";
type DetailTab =
  { kind: "agent" } | { kind: "testcase"; id: string } | { kind: "finding"; id: string };

export function SessionPanel({
  session,
  steps,
  id,
  passed,
  done,
  findingsCount,
  paneExpanded,
  setPaneExpanded,
  load,
  refresh,
}: {
  session: Session;
  steps: ToolStep[];
  id: string;
  passed: number;
  done: number;
  findingsCount: number;
  paneExpanded: boolean;
  setPaneExpanded: (value: boolean) => void;
  load: () => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const { run } = useErrors();
  const [tab, setTab] = useState<PaneTab>("agents");
  const [detail, setDetail] = useState<DetailTab | null>(null);
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const testCases = session.testCases as LinkedTestCase[];
  const visibleFindings = session.findings.filter((f) => f.title.toLowerCase().includes(q));
  const detailTestCase =
    detail?.kind === "testcase" ? testCases.find((t) => t.id === detail.id) : undefined;
  const detailFinding =
    detail?.kind === "finding" ? session.findings.find((f) => f.id === detail.id) : undefined;
  const tcIndex = detailTestCase ? testCases.indexOf(detailTestCase) : 0;
  const findingIndex = detailFinding ? session.findings.indexOf(detailFinding) : 0;

  return (
    <aside
      className="flex min-w-0 flex-col overflow-y-auto border-l border-border bg-panel max-[1100px]:overflow-y-visible max-[1100px]:border-l-0 max-[1100px]:border-t max-[1100px]:border-border"
      aria-label="Report panel"
    >
      <div className="sticky top-0 z-[2] flex h-9 flex-none items-stretch border-b border-border bg-panel px-2.5 max-[760px]:overflow-x-auto">
        <TabList
          label="Panel"
          value={detail ? "" : tab}
          onChange={(t) => {
            setTab(t as PaneTab);
            setDetail(null);
          }}
          tabs={[
            { id: "agents", label: "Agents", count: 1 },
            { id: "testcases", label: "Test cases", count: session.testCases.length },
            { id: "findings", label: "Findings", count: session.findings.length },
            { id: "details", label: "Details" },
          ]}
        />
        {detail && (
          <DetailTabChip
            label={
              detail.kind === "agent"
                ? "Agent"
                : detail.kind === "testcase"
                  ? "Test case"
                  : "Finding"
            }
            onClose={() => setDetail(null)}
          />
        )}
        <span className="flex-1" />
        <button
          type="button"
          className={ICON_BTN}
          aria-label={paneExpanded ? "Shrink panel" : "Expand panel"}
          aria-pressed={paneExpanded}
          onClick={() => setPaneExpanded(!paneExpanded)}
        >
          <Plus size={15} strokeWidth={1.5} className={paneExpanded ? "rotate-45" : ""} />
        </button>
      </div>
      {detail?.kind === "agent" ? (
        <AgentDetail session={session} steps={steps} index={0} total={1} />
      ) : detailTestCase ? (
        <TestCaseDetail
          session={session}
          steps={steps}
          testCase={detailTestCase}
          findings={session.findings}
          index={tcIndex}
          total={testCases.length}
          onPrev={
            tcIndex > 0
              ? () => setDetail({ kind: "testcase", id: testCases[tcIndex - 1].id })
              : undefined
          }
          onNext={
            tcIndex < testCases.length - 1
              ? () => setDetail({ kind: "testcase", id: testCases[tcIndex + 1].id })
              : undefined
          }
          onOpenFinding={(fid) => setDetail({ kind: "finding", id: fid })}
        />
      ) : detailFinding ? (
        <FindingDetail
          session={session}
          steps={steps}
          finding={detailFinding}
          index={findingIndex}
          total={session.findings.length}
          onPrev={
            findingIndex > 0
              ? () => setDetail({ kind: "finding", id: session.findings[findingIndex - 1].id })
              : undefined
          }
          onNext={
            findingIndex < session.findings.length - 1
              ? () => setDetail({ kind: "finding", id: session.findings[findingIndex + 1].id })
              : undefined
          }
          onReload={async () => {
            await load();
            void refresh();
          }}
          onStatusChange={async (status) => {
            const result = await run("Could not update finding", () =>
              api.setFindingStatus(detailFinding.id, status),
            );
            if (result.ok) {
              await load();
              void refresh();
            }
          }}
        />
      ) : (
        <div className="flex flex-col gap-2 px-4 pt-3.5 pb-6 max-[760px]:pt-3">
          <div className="mb-1.5 flex h-[38px] items-center gap-[9px] rounded-card border border-border bg-surface px-3 text-text-2">
            <Search size={15} strokeWidth={1.5} />
            <input
              className="min-w-0 flex-1 border-0 bg-transparent [font:inherit] focus:outline-none"
              placeholder="Search…"
              value={query}
              aria-label="Search panel"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {tab === "agents" && (
            <AgentsTab
              session={session}
              steps={steps}
              done={done}
              passed={passed}
              findingsCount={findingsCount}
              onOpenAgent={() => setDetail({ kind: "agent" })}
            />
          )}

          {tab === "testcases" && (
            <TestCasesTab
              id={id}
              testCases={testCases}
              findings={session.findings}
              query={query}
              onOpenTestCase={(tcId) => setDetail({ kind: "testcase", id: tcId })}
              onOpenFinding={(fid) => setDetail({ kind: "finding", id: fid })}
              load={load}
            />
          )}

          {tab === "findings" && (
            <FindingsTab
              id={id}
              status={session.status}
              visibleFindings={visibleFindings}
              onOpenFinding={(fid) => setDetail({ kind: "finding", id: fid })}
              load={load}
              refresh={() => void refresh()}
            />
          )}

          {tab === "details" && <DetailsTab id={id} session={session} load={load} />}
        </div>
      )}
    </aside>
  );
}
