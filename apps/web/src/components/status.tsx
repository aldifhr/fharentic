import type { Session } from "@fharentic/shared/types";
import { Check, Circle, Loader2, X } from "lucide-react";

const PILL_BASE =
  "inline-flex items-center rounded-[6px] px-[7px] py-px align-[1px] text-[11.5px] leading-[1.5] font-semibold whitespace-nowrap";

const STATUS_PILL: Record<Session["status"], string> = {
  completed: "bg-lime-tint text-green",
  running: "bg-amber-tint text-amber",
  failed: "bg-red-tint text-[#b3261e]",
};

export function StatusPill({ status }: { status: Session["status"] }) {
  return (
    <span className={`${PILL_BASE} ${STATUS_PILL[status]}`}>
      {status[0].toUpperCase() + status.slice(1)}
    </span>
  );
}

/** Outline circle / lime check status mark, as in plain session rows. */
export function StatusIcon({ status }: { status: Session["status"] }) {
  const mark = "grid size-5 flex-none place-items-center";
  if (status === "completed")
    return (
      <span className={`${mark} rounded-full bg-lime text-black`} role="img" aria-label="Completed">
        <Check size={12} strokeWidth={3} />
      </span>
    );
  if (status === "running")
    return (
      <span className={`${mark} text-amber`} role="img" aria-label="Running">
        <Loader2 size={16} strokeWidth={1.5} className="animate-spin" />
      </span>
    );
  if (status === "failed")
    return (
      <span className={`${mark} text-red`} role="img" aria-label="Failed">
        <X size={16} strokeWidth={1.5} />
      </span>
    );
  return (
    <span className={`${mark} text-text-3`} role="img" aria-label={status}>
      <Circle size={16} strokeWidth={1.5} />
    </span>
  );
}

const SEVERITY_PILL: Record<string, string> = {
  critical: "border border-border-strong bg-transparent text-text-2",
  high: "border border-border-strong bg-transparent text-text-2",
  medium: "border border-border-strong bg-transparent text-text-2",
  low: "border border-border-strong bg-transparent text-text-2",
};

export function SeverityPill({ severity }: { severity: string }) {
  return (
    <span className={`${PILL_BASE} ${SEVERITY_PILL[severity] ?? ""}`}>
      {severity[0].toUpperCase() + severity.slice(1)}
    </span>
  );
}
