import type { Session } from "@fharentic/shared/types";
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { useErrors } from "../errors";
import { SeverityPill } from "./status";

export function FindingCard({
  f,
  sessionId,
  reload,
}: {
  f: Session["findings"][number];
  sessionId: string;
  reload: () => Promise<void>;
}) {
  const { run } = useErrors();
  const [open, setOpen] = useState(false);
  const setStatus = async (status: string) => {
    const result = await run("Could not update finding", () => api.setFindingStatus(f.id, status));
    if (result.ok) await reload();
  };
  return (
    <div className="mb-2.5 rounded-card border border-border bg-surface px-4 py-0.5">
      <button
        type="button"
        className="flex min-h-11 w-full items-center gap-2.5 py-2 text-left"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <SeverityPill severity={f.severity} />
        <strong className="flex-1 font-semibold">{f.title}</strong>
        <span className="text-[12.5px] leading-[1.45] text-text-2">
          {f.area} · {f.status}
        </span>
        <ChevronDown size={15} className={open ? "rotate-180" : ""} />
      </button>
      {open && (
        <div className="pb-3.5">
          <p>{f.description}</p>
          <h4>Steps to reproduce</h4>
          <pre className="mt-1 mb-2.5 rounded-[6px] border border-border bg-paper px-3 py-2.5 text-[12.5px] whitespace-pre-wrap">
            {f.repro}
          </pre>
          <p>
            <strong>Expected:</strong> {f.expected || "—"}
          </p>
          <p>
            <strong>Actual:</strong> {f.actual || "—"}
          </p>
          {f.evidence && (
            <p>
              <strong>Evidence:</strong> {f.evidence}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {f.status !== "quarantined" && (
              <button
                type="button"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface px-3.5 text-[13.5px] font-medium text-text hover:bg-paper"
                onClick={() => void setStatus("quarantined")}
              >
                Quarantine
              </button>
            )}
            {f.status !== "resolved" && (
              <button
                type="button"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface px-3.5 text-[13.5px] font-medium text-text hover:bg-paper"
                onClick={() => void setStatus("resolved")}
              >
                Mark resolved
              </button>
            )}
            {f.status !== "open" && (
              <button
                type="button"
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[6px] border border-border bg-surface px-3.5 text-[13.5px] font-medium text-text hover:bg-paper"
                onClick={() => void setStatus("open")}
              >
                Reopen
              </button>
            )}
            <span className="text-[12.5px] leading-[1.45] text-text-2">session {sessionId}</span>
          </div>
        </div>
      )}
    </div>
  );
}
