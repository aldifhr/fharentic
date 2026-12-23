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
      <h3 className="pane-section">Classification</h3>
      <div className="row-gap">
        <label className="status-select">
          Classification
          <select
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
        <span className="meta">Reproduction: {reproductionLabel(finding)}</span>
        {category && <span className="meta">Category: {category}</span>}
      </div>
      <div className="row-gap triage-actions">
        <label className="wai-note">
          Working-as-intended note (optional, saved to knowledge)
          <input
            value={waiNote}
            placeholder="Why this behavior is intended"
            onChange={(e) => setWaiNote(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn-outline-sm"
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
          className="btn-outline-sm"
          disabled={busy}
          onClick={() => void propose()}
        >
          <Sparkles size={13} strokeWidth={1.5} /> {busy ? "Proposing…" : "Propose triage fix"}
        </button>
      </div>

      {proposals !== null && (
        <div>
          {proposals.length === 0 ? (
            <p className="pane-prose muted">
              No fix was proposed for this session's failures. Nothing was changed.
            </p>
          ) : (
            proposals.map((proposal) => (
              <div className="card triage-proposal" key={proposal.id}>
                <strong>{proposal.title}</strong>
                {proposal.path && <span className="meta mono">{proposal.path}</span>}
                {proposal.explanation && <p className="pane-prose">{proposal.explanation}</p>}
                {proposal.diff ? (
                  <pre className="diff-block">{proposal.diff}</pre>
                ) : proposal.content ? (
                  <pre className="diff-block">{proposal.content}</pre>
                ) : null}
                {applied[proposal.id] ? (
                  <p className="meta" role="status">
                    Applied after your approval.
                  </p>
                ) : proposal.content ? (
                  <>
                    <label className="approve-row">
                      <input
                        type="checkbox"
                        checked={Boolean(approved[proposal.id])}
                        onChange={(e) =>
                          setApproved((prev) => ({ ...prev, [proposal.id]: e.target.checked }))
                        }
                      />
                      Saya menyetujui penerapan perubahan ini ke {proposal.path || "file tersebut"}
                    </label>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!approved[proposal.id] || busy}
                      onClick={() => void apply(proposal)}
                    >
                      Setujui &amp; terapkan
                    </button>
                  </>
                ) : (
                  <p className="meta">
                    Proposal ini hanya berupa diff tanpa isi file lengkap, jadi tidak bisa
                    diterapkan otomatis dari sini.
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
