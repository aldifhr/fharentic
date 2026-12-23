import type { Step } from "@fharentic/shared/types";
import {
  ArrowDownUp,
  Camera,
  CheckCircle2,
  ChevronRight,
  ChevronsUpDown,
  Clock,
  Globe,
  Keyboard,
  ListChecks,
  Loader2,
  MousePointerClick,
  Play,
  X,
} from "lucide-react";
import { useState } from "react";
import { clock } from "../lib";

export type ToolKind =
  "navigate" | "type" | "click" | "assert" | "wait" | "scroll" | "screenshot" | "select" | "check";

/** Step plus the optional tooling fields the server is adding; label is the
 *  fallback when action/tool/target/value/result are absent. */
export type ToolStep = Step & {
  action?: string;
  tool?: ToolKind;
  target?: string;
  value?: string;
  result?: string;
  offsetMs?: number;
  problem?: boolean;
};

const TOOL_ICONS: Record<ToolKind, typeof Play> = {
  navigate: Globe,
  type: Keyboard,
  click: MousePointerClick,
  assert: CheckCircle2,
  wait: Clock,
  scroll: ArrowDownUp,
  screenshot: Camera,
  select: ChevronsUpDown,
  check: ListChecks,
};

/**
 * One tooling step in the session transcript: a flat ~28px muted row
 * (tool icon, human label, chevron), expanding to target / masked value /
 * result. No card, no status colour — except a spinner while running and
 * a red cross on failure.
 */
export function StepRow({
  step,
  screenshotUrl,
}: {
  step: ToolStep;
  /** Set when the run's screenshot is available from the server. */
  screenshotUrl?: string;
}) {
  const [open, setOpen] = useState(false);
  const [shotFailed, setShotFailed] = useState(false);
  const Icon = step.tool ? TOOL_ICONS[step.tool] : Play;
  const label = step.action ?? step.label;
  const detailRow = "mb-1 [overflow-wrap:anywhere]";
  const detailKey = "inline-block min-w-[52px] text-xs font-semibold text-text-3";
  return (
    <div>
      <button
        type="button"
        className="flex h-7 w-full items-center gap-2 px-0.5 text-left text-[13px] text-[#76766e] hover:text-text"
        aria-expanded={open}
        aria-label={`${label} (${step.status})`}
        onClick={() => setOpen(!open)}
      >
        <Icon size={14} strokeWidth={1.5} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {step.status === "running" && (
          <Loader2 size={13} strokeWidth={1.5} className="animate-spin" aria-hidden />
        )}
        {step.status === "failed" && (
          <X size={13} strokeWidth={1.5} className="text-red" aria-hidden />
        )}
        <ChevronRight size={14} strokeWidth={1.5} className={open ? "rotate-90" : ""} aria-hidden />
      </button>
      {open && (
        <div className="pt-1 pr-0.5 pb-2.5 pl-6 text-[13px] leading-[1.55] text-text-2">
          {step.target && (
            <p className={detailRow}>
              <span className={detailKey}>Target</span> <code>{step.target}</code>
            </p>
          )}
          {step.value && (
            <p className={detailRow}>
              <span className={detailKey}>Value</span> <code>{step.value}</code>
            </p>
          )}
          {step.result && (
            <p className={detailRow}>
              <span className={detailKey}>Result</span> {step.result}
            </p>
          )}
          {!step.result && step.detail && <p className={detailRow}>{step.detail}</p>}
          {step.tool === "screenshot" &&
            (screenshotUrl && !shotFailed ? (
              <a
                href={screenshotUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-2 block overflow-hidden rounded-card border border-border bg-paper"
              >
                <img
                  src={screenshotUrl}
                  alt="Screenshot captured during the run"
                  className="block w-full"
                  onError={() => setShotFailed(true)}
                />
              </a>
            ) : (
              <div className="mt-2 rounded-card border border-dashed border-border-strong bg-paper px-3 py-[22px] text-center text-[12.5px] text-text-2">
                No screenshot captured
              </div>
            ))}
          {step.at && <p className="text-[12.5px] leading-[1.45] text-text-2">{clock(step.at)}</p>}
        </div>
      )}
    </div>
  );
}
