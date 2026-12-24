import type { Finding } from "@fharentic/shared/types";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import type { ToolStep } from "../../components/StepRow";
import { FindingTriage } from "../FindingTriage";
import { DetailMeta } from "./DetailMeta";
import { EvidencePanel } from "./EvidencePanel";
import { statusPill } from "./status";
import {
  BTN_OUTLINE_SM,
  META,
  PANE_DETAIL,
  PANE_DETAIL_TITLE,
  PANE_PROSE,
  PANE_SECTION,
  RESULT_P,
} from "./styles";
import type { RunSession } from "./types";

function fixPrompt(f: Finding, sessionTitle: string): string {
  return [
    `# Fix: ${f.title}`,
    "",
    `Session: ${sessionTitle}`,
    `Severity: ${f.severity} · Area: ${f.area} · Status: ${f.status}`,
    "",
    f.description,
    "",
    "## Steps to reproduce",
    f.repro,
    "",
    `Expected: ${f.expected || "—"}`,
    `Actual: ${f.actual || "—"}`,
    f.evidence ? `\nEvidence: ${f.evidence}` : "",
  ]
    .filter((line, i, all) => line !== "" || all[i - 1] !== "")
    .join("\n");
}

function bugReport(f: Finding, session: RunSession): string {
  const status = f.status === "open" ? "Needs review" : f.status;
  const repro = f.repro
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i) => `${i + 1}. ${l.replace(/^\d+[.)]\s*/, "")}`)
    .join("\n");
  return [
    `# ${f.title}`,
    "",
    `**Status:** ${status}`,
    `**Severity:** ${f.severity} · **Area:** ${f.area}`,
    session.targetUrl ? `**Target:** ${session.targetUrl}` : "",
    `**Session:** ${session.title} (${session.id})`,
    session.runMode ? `**Run mode:** ${session.runMode}` : "",
    "",
    "## Steps to reproduce",
    repro || "—",
    "",
    "## Expected",
    f.expected || "—",
    "",
    "## Actual",
    f.actual || f.description || "—",
    f.evidence ? `\n## Evidence\n${f.evidence}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function FindingDetail({
  session,
  steps,
  finding,
  index,
  total,
  onPrev,
  onNext,
  onStatusChange,
  onReload,
}: {
  session: RunSession;
  steps: ToolStep[];
  finding: Finding;
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
  onStatusChange: (status: string) => void;
  onReload?: () => Promise<void>;
}) {
  const [copied, setCopied] = useState(false);
  const [bugCopied, setBugCopied] = useState(false);
  const reproLines = finding.repro
    .split("\n")
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
  return (
    <div className={PANE_DETAIL}>
      <DetailMeta
        left={
          <>
            {statusPill(
              finding.status === "resolved"
                ? "finished"
                : finding.status === "quarantined"
                  ? "blocked"
                  : "idle",
              finding.status === "open" ? "Needs review" : finding.status,
            )}
            <span className={META}>Finding</span>
            <span className={META}>Severity: {finding.severity}</span>
          </>
        }
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className={PANE_DETAIL_TITLE}>{finding.title}</h2>
      <p className={PANE_PROSE}>{finding.description}</p>
      <h3 className={PANE_SECTION}>Triage</h3>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={BTN_OUTLINE_SM}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(fixPrompt(finding, session.title));
              setCopied(true);
              setTimeout(() => setCopied(false), 1600);
            } catch {
              setCopied(false);
            }
          }}
        >
          <Copy size={13} strokeWidth={1.5} /> {copied ? "Copied" : "Copy fix prompt"}
        </button>
        <button
          type="button"
          className={BTN_OUTLINE_SM}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(bugReport(finding, session));
              setBugCopied(true);
              setTimeout(() => setBugCopied(false), 1600);
            } catch {
              setBugCopied(false);
            }
          }}
        >
          <Copy size={13} strokeWidth={1.5} /> {bugCopied ? "Copied" : "Copy bug report"}
        </button>
        <label className="inline-flex items-center gap-[7px] text-[13px] font-medium text-text-2">
          Status
          <select
            className="h-[29px] rounded-[6px] border border-border bg-surface px-2 text-[13px] text-text [font-family:inherit] [font-weight:inherit]"
            aria-label="Finding status"
            value={finding.status}
            onChange={(e) => onStatusChange(e.target.value)}
          >
            <option value="open">open</option>
            <option value="quarantined">quarantined</option>
            <option value="resolved">resolved</option>
          </select>
        </label>
        {finding.status === "open" && (
          <button
            type="button"
            className={BTN_OUTLINE_SM}
            onClick={() => onStatusChange("resolved")}
          >
            <Check size={13} strokeWidth={2} /> Accept
          </button>
        )}
      </div>
      <FindingTriage
        finding={finding}
        sessionId={session.id}
        reload={onReload ?? (async () => {})}
      />
      <h3 className={PANE_SECTION}>Expected / actual</h3>
      <div className="grid grid-cols-2 gap-4 max-[760px]:grid-cols-1">
        <div>
          <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
            Expected
          </span>
          <p className={RESULT_P}>{finding.expected || "—"}</p>
        </div>
        <div>
          <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
            Actual
          </span>
          <p className={RESULT_P}>{finding.actual || "—"}</p>
        </div>
      </div>
      <h3 className={PANE_SECTION}>Steps to reproduce</h3>
      {reproLines.length > 0 ? (
        <ol className="m-0 pl-[22px] text-sm leading-[1.9] text-text-2">
          {reproLines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: repro lines have no stable id
            <li key={i}>{line}</li>
          ))}
        </ol>
      ) : (
        <p className={PANE_PROSE}>No reproduction steps recorded.</p>
      )}
      {finding.evidence && (
        <p className={PANE_PROSE}>
          <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
            Evidence
          </span>{" "}
          {finding.evidence}
        </p>
      )}
      <h3 className={PANE_SECTION}>Evidence replay</h3>
      <EvidencePanel session={session} steps={steps} />
    </div>
  );
}
