import type { Finding } from "@fharentic/shared/types";
import { Check, Sparkles } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useErrors } from "../errors";
import {
  CLASSIFICATIONS,
  type FindingExtras,
  normalizeClassification,
  reproductionLabel,
  type TriageProposal,
} from "../features";

export type ExtendedFinding = Finding & FindingExtras;

/**
 * Finding triage controls: failure classification (manual override),
 * reproduction status, working-as-intended (feeds product knowledge), and
 * AI-triage fix proposals shown as a diff that is applied only after an
 * explicit approval checkbox + button. Nothing changes files silently.
 */
export function FindingTriage({
  finding,
  sessionId,
  reload,
}: {
  finding: ExtendedFinding;
  sessionId: string;
  reload: () => Promise<void>;
}) {
  const { run } = useErrors();
  const [proposals, setProposals] = useState<TriageProposal[] | null>(null);
  const [approved, setApproved] = useState<Record<string, boolean>>({});
  const [applied, setApplied] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [waiNote, setWaiNote] = useState("");
  const classification = normalizeClassification(finding.classification);
  const category = typeof finding.category === "string" ? finding.category : "";

  const propose = async () => {
    if (busy) return;
    setBusy(true);
    const result = await run("Triage proposal failed", () => api.triage(sessionId));
    setBusy(false);
    if (result.ok) setProposals(result.value);
  };

  const apply = async (proposal: TriageProposal) => {
    if (!proposal.content || !approved[proposal.id] || busy) return;
    setBusy(true);
    const result = await run("Could not apply the triage fix", () =>
      api.triageApply(proposal.path, proposal.content as string),
    );
    setBusy(false);
    if (!result.ok) return;
    setApplied((prev) => ({ ...prev, [proposal.id]: true }));
    await reload();
  };

  return (
    <>
      <h3 className="text-[15px] font-semibold mt-[22px] mb-2">Classification</h3>
      <div className="flex gap-2 items-center flex-wrap">
        <label className="inline-flex items-center gap-[7px] text-[13px] font-medium text-text-2">
          Classification
          <select
            className="h-[29px] border border-border rounded-md bg-surface [font:inherit] text-[13px] px-2 text-text"
            aria-label="Finding classification"
            value={classification}
            onChange={async (e) => {
              const result = await run("Could not save classification", () =>
                api.setClassification(finding.id, e.target.value),
              );
              if (result.ok) await reload();
            }}
          >
            <option value="" disabled>
              Not classified yet
            </option>
            {CLASSIFICATIONS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <span className="text-text-2 text-[12.5px] leading-[1.45]">
          Reproduction: {reproductionLabel(finding)}
        </span>
        {category && (
          <span className="text-text-2 text-[12.5px] leading-[1.45]">Category: {category}</span>
        )}
      </div>
      <div className="flex gap-2 items-center flex-wrap mt-2.5">
        <label className="flex flex-col gap-[5px] font-medium text-[13px] flex-[1_1_260px]">
          Working-as-intended note (optional, saved to knowledge)
          <input
            className="[font-family:inherit] [font-size:inherit] [line-height:inherit] font-normal border border-border rounded-md px-[11px] py-2 bg-surface text-text h-[38px] min-w-0"
            value={waiNote}
            placeholder="Why this behavior is intended"
            onChange={(e) => setWaiNote(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 h-[29px] px-[11px] border border-border rounded-md bg-surface text-[13px] font-medium text-text no-underline whitespace-nowrap hover:bg-paper"
          onClick={async () => {
            const result = await run("Could not mark working as intended", () =>
              api.workingAsIntended(finding.id, waiNote),
            );
            if (result.ok) await reload();
          }}
        >
          <Check size={13} strokeWidth={2} /> Working as intended
        </button>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 h-[29px] px-[11px] border border-border rounded-md bg-surface text-[13px] font-medium text-text no-underline whitespace-nowrap hover:bg-paper"
          disabled={busy}
          onClick={() => void propose()}
        >
          <Sparkles size={13} strokeWidth={1.5} /> {busy ? "Proposing…" : "Propose triage fix"}
        </button>
      </div>

      {proposals !== null && (
        <div>
          {proposals.length === 0 ? (
            <p className="text-text-2 text-sm leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere]">
              No fix was proposed for this session's failures. Nothing was changed.
            </p>
          ) : (
            proposals.map((proposal) => (
              <div
                className="bg-surface border border-border rounded-card flex flex-col gap-2 px-4 py-[14px] mt-3 items-start"
                key={proposal.id}
              >
                <strong>{proposal.title}</strong>
                {proposal.path && (
                  <span className="text-text-2 text-[12.5px] leading-[1.45] font-[ui-monospace,SFMono-Regular,Menlo,monospace]">
                    {proposal.path}
                  </span>
                )}
                {proposal.explanation && (
                  <p className="text-text-2 text-sm leading-[1.6] whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {proposal.explanation}
                  </p>
                )}
                {proposal.diff ? (
                  <pre className="bg-paper border border-border rounded-md px-3.5 py-3 overflow-x-auto whitespace-pre-wrap [word-break:break-word] text-[12.5px] leading-[1.55]">
                    {proposal.diff}
                  </pre>
                ) : proposal.content ? (
                  <pre className="bg-paper border border-border rounded-md px-3.5 py-3 overflow-x-auto whitespace-pre-wrap [word-break:break-word] text-[12.5px] leading-[1.55]">
                    {proposal.content}
                  </pre>
                ) : null}
                {applied[proposal.id] ? (
                  <p className="text-text-2 text-[12.5px] leading-[1.45]" role="status">
                    Applied after your approval.
                  </p>
                ) : proposal.content ? (
                  <>
                    <label className="flex items-start gap-2 text-[13px] cursor-pointer [&_input]:mt-0.5">
                      <input
                        type="checkbox"
                        checked={Boolean(approved[proposal.id])}
                        onChange={(e) =>
                          setApproved((prev) => ({ ...prev, [proposal.id]: e.target.checked }))
                        }
                      />
                      I approve applying this change to {proposal.path || "this file"}
                    </label>
                    <button
                      type="button"
                      className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-sm font-semibold rounded-md justify-center no-underline hover:bg-lime-hover"
                      disabled={!approved[proposal.id] || busy}
                      onClick={() => void apply(proposal)}
                    >
                      Approve &amp; apply
                    </button>
                  </>
                ) : (
                  <p className="text-text-2 text-[12.5px] leading-[1.45]">
                    This proposal is a diff without the full file contents, so it cannot be applied
                    automatically from here.
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </>
  );
}
