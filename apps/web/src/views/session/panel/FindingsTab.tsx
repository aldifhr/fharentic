import type { Session } from "@fharentic/shared/types";
import { Plus } from "lucide-react";
import { useState } from "react";
import { api } from "../../../api";
import { SeverityPill } from "../../../components/status";
import { useErrors } from "../../../errors";
import { BTN_OUTLINE_SM, FIELD_CONTROL, FIELD_LABEL, META } from "../styles";

const EMPTY_FINDING = {
  title: "",
  severity: "medium",
  area: "",
  repro: "",
  expected: "",
  actual: "",
  evidence: "",
};

export function FindingsTab({
  id,
  status,
  visibleFindings,
  onOpenFinding,
  load,
  refresh,
}: {
  id: string;
  status: Session["status"];
  visibleFindings: Session["findings"];
  onOpenFinding: (id: string) => void;
  load: () => Promise<void>;
  refresh: () => void;
}) {
  const { run } = useErrors();
  const [showFindingForm, setShowFindingForm] = useState(false);
  const [nf, setNf] = useState(EMPTY_FINDING);

  return (
    <>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={BTN_OUTLINE_SM}
          onClick={() => setShowFindingForm(!showFindingForm)}
        >
          <Plus size={13} /> Add finding
        </button>
      </div>
      {showFindingForm && (
        <form
          className="mb-5 flex max-w-[672px] flex-col gap-3 rounded-card border border-border bg-surface px-[18px] py-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const result = await run("Could not save the finding", () => api.addFinding(id, nf));
            if (!result.ok) return;
            setNf(EMPTY_FINDING);
            setShowFindingForm(false);
            await load();
            refresh();
          }}
        >
          <label className={FIELD_LABEL}>
            Title
            <input
              className={`${FIELD_CONTROL} h-[38px]`}
              required
              value={nf.title}
              onChange={(e) => setNf({ ...nf, title: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
            <label className={FIELD_LABEL}>
              Severity
              <select
                className={`${FIELD_CONTROL} h-[38px]`}
                value={nf.severity}
                onChange={(e) => setNf({ ...nf, severity: e.target.value })}
              >
                {["critical", "high", "medium", "low"].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className={FIELD_LABEL}>
              Area
              <input
                className={`${FIELD_CONTROL} h-[38px]`}
                value={nf.area}
                onChange={(e) => setNf({ ...nf, area: e.target.value })}
              />
            </label>
          </div>
          <label className={FIELD_LABEL}>
            Steps to reproduce
            <textarea
              className={FIELD_CONTROL}
              rows={3}
              value={nf.repro}
              onChange={(e) => setNf({ ...nf, repro: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
            <label className={FIELD_LABEL}>
              Expected
              <input
                className={`${FIELD_CONTROL} h-[38px]`}
                value={nf.expected}
                onChange={(e) => setNf({ ...nf, expected: e.target.value })}
              />
            </label>
            <label className={FIELD_LABEL}>
              Actual
              <input
                className={`${FIELD_CONTROL} h-[38px]`}
                value={nf.actual}
                onChange={(e) => setNf({ ...nf, actual: e.target.value })}
              />
            </label>
          </div>
          <label className={FIELD_LABEL}>
            Evidence (link or note)
            <input
              className={`${FIELD_CONTROL} h-[38px]`}
              value={nf.evidence}
              onChange={(e) => setNf({ ...nf, evidence: e.target.value })}
            />
          </label>
          <button
            className="inline-flex h-9 items-center justify-center gap-[7px] self-start rounded-[6px] bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
            type="submit"
          >
            Save finding
          </button>
        </form>
      )}
      {visibleFindings.length === 0 ? (
        <p className={META}>No findings{status === "running" ? " yet — run in progress." : "."}</p>
      ) : (
        visibleFindings.map((f) => (
          <button
            type="button"
            key={f.id}
            className="mb-2 flex w-full items-center gap-2.5 rounded-card border border-border bg-surface px-3.5 py-3 text-left hover:bg-panel"
            onClick={() => onOpenFinding(f.id)}
          >
            <SeverityPill severity={f.severity} />
            <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold">
              {f.title}
            </span>
            <span className={META}>
              {f.area} · {f.status}
            </span>
          </button>
        ))
      )}
    </>
  );
}
