import type { Session, TestCase } from "@fharentic/shared/types";
import { Check, Circle, Loader2, Pause, X } from "lucide-react";
import { STATUS_OUTLINE, STATUS_TONE } from "./styles";

export function statusPill(kind: string, label: string) {
  return (
    <span
      className={`${STATUS_OUTLINE} ${STATUS_TONE[kind] ?? "border-border-strong text-text-2"}`}
    >
      {label}
    </span>
  );
}

export function AgentStatusPill({ status }: { status: Session["status"] }) {
  if (status === "completed")
    return (
      <span className={`${STATUS_OUTLINE} ${STATUS_TONE.finished}`}>
        <Check size={12} strokeWidth={2.5} /> Finished
      </span>
    );
  if (status === "running")
    return (
      <span className={`${STATUS_OUTLINE} ${STATUS_TONE.running}`}>
        <Loader2 size={12} className="animate-spin" /> Running
      </span>
    );
  return (
    <span className={`${STATUS_OUTLINE} ${STATUS_TONE.idle}`}>
      <Pause size={12} strokeWidth={1.5} /> Idle
    </span>
  );
}

export function TestCaseStatusPill({ status }: { status: TestCase["status"] }) {
  const map = {
    pass: ["finished", "Passed"],
    fail: ["failed", "Failed"],
    blocked: ["blocked", "Blocked"],
    untested: ["idle", "Needs review"],
  } as const;
  const [kind, label] = map[status];
  return statusPill(kind, label);
}

export function TestCaseStatusIcon({ status }: { status: TestCase["status"] }) {
  const mark = "grid size-5 flex-none place-items-center";
  if (status === "pass")
    return (
      <span className={`${mark} rounded-full bg-lime text-black`} role="img" aria-label="Passed">
        <Check size={12} strokeWidth={3} />
      </span>
    );
  if (status === "fail")
    return (
      <span className={`${mark} text-red`} role="img" aria-label="Failed">
        <X size={15} strokeWidth={1.5} />
      </span>
    );
  if (status === "blocked")
    return (
      <span className={`${mark} text-amber`} role="img" aria-label="Blocked">
        <Pause size={14} strokeWidth={1.5} />
      </span>
    );
  return (
    <span className={`${mark} text-text-3`} role="img" aria-label="Untested">
      <Circle size={15} strokeWidth={1.5} />
    </span>
  );
}
