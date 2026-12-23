import type { Session } from "@fharentic/shared/types";
import { Check, Loader2, Pause } from "lucide-react";
import type { ToolStep } from "../../../components/StepRow";
import { SeverityPill } from "../../../components/status";
import { duration } from "../../../lib";
import { META } from "../styles";

export function AgentsTab({
  session,
  steps,
  done,
  passed,
  findingsCount,
  onOpenAgent,
}: {
  session: Session;
  steps: ToolStep[];
  done: number;
  passed: number;
  findingsCount: number;
  onOpenAgent: () => void;
}) {
  return (
    <>
      <button
        type="button"
        className="w-full rounded-card border border-border bg-surface px-4 py-3.5 text-left hover:bg-panel"
        onClick={onOpenAgent}
      >
        <span className="mb-1.5 flex items-center gap-2.5">
          {session.status === "completed" ? (
            <span className="inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] font-semibold text-[#2e9e5b]">
              <Check size={13} strokeWidth={2.5} /> Finished
            </span>
          ) : session.status === "running" ? (
            <span className="inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] font-semibold text-amber">
              <Loader2 size={13} className="animate-spin" /> Running
            </span>
          ) : (
            <span className="inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] font-semibold text-[#8a8a82]">
              <Pause size={13} strokeWidth={1.5} /> Idle
            </span>
          )}
          <strong className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold">
            {session.title}
          </strong>
          <span className={META}>{duration(session.durationSec)}</span>
        </span>
        <span className="line-clamp-2 text-[13.5px] leading-[1.55] text-text-2">
          {session.summary ||
            `${done}/${steps.length} steps · ${passed}/${session.testCases.length} tests passed · ${
              session.runMode === "real" ? "real browser run" : "simulated run"
            }`}
        </span>
      </button>
      <div className="mb-4 flex gap-[22px]">
        <div className="flex flex-col">
          <strong className="text-[26px] font-semibold tracking-[-0.02em]">{findingsCount}</strong>
          <span className="text-[12.5px] text-text-2">findings</span>
        </div>
        <div className="flex flex-col">
          <strong className="text-[26px] font-semibold tracking-[-0.02em]">
            {passed}/{session.testCases.length}
          </strong>
          <span className="text-[12.5px] text-text-2">tests passed</span>
        </div>
        <div className="flex flex-col">
          <strong className="text-[26px] font-semibold tracking-[-0.02em]">
            {duration(session.durationSec)}
          </strong>
          <span className="text-[12.5px] text-text-2">duration</span>
        </div>
      </div>
      {session.findings.map((f) => (
        <div
          className="flex items-center gap-[9px] border-b border-border py-2 text-[13.5px]"
          key={f.id}
        >
          <SeverityPill severity={f.severity} />
          <span>{f.title}</span>
        </div>
      ))}
    </>
  );
}
