import { Check } from "lucide-react";
import type { ToolStep } from "../../components/StepRow";
import { duration } from "../../lib";
import { DetailMeta } from "./DetailMeta";
import { EvidencePanel } from "./EvidencePanel";
import { AgentStatusPill } from "./status";
import { PANE_DETAIL, PANE_DETAIL_TITLE, PANE_PROSE, PANE_SECTION } from "./styles";
import { type RunSession, runModeLabel } from "./types";

export function AgentDetail({
  session,
  steps,
  index,
  total,
  onPrev,
  onNext,
}: {
  session: RunSession;
  steps: ToolStep[];
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const passed = session.testCases.filter((t) => t.status === "pass").length;
  return (
    <div className={PANE_DETAIL}>
      <DetailMeta
        left={<AgentStatusPill status={session.status} />}
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className={PANE_DETAIL_TITLE}>{session.title}</h2>
      <p className="mb-1 text-[13px] text-text-2">
        {duration(session.durationSec)} · {session.providerName} · {session.model} ·{" "}
        {runModeLabel(session)}
      </p>
      <h3 className={PANE_SECTION}>Summary</h3>
      <p className={PANE_PROSE}>{session.summary || "Run has not finished yet."}</p>
      <p className="mt-2.5 flex items-center gap-1.5 text-[13.5px] font-semibold text-[#2e9e5b]">
        <Check size={14} strokeWidth={2.5} /> Passed ({passed})
      </p>
      <h3 className={PANE_SECTION}>Run detail</h3>
      <EvidencePanel session={session} steps={steps} />
    </div>
  );
}
