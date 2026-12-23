import type { Session, Step } from "@fharentic/shared/types";
import {
  Activity,
  ArrowDownUp,
  ArrowUp,
  BookOpen,
  Bug,
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Circle,
  ClipboardList,
  Clock,
  FlaskConical,
  Globe,
  Home,
  Keyboard,
  Layers,
  ListChecks,
  Loader2,
  Map as MapIcon,
  Mic,
  Monitor,
  MousePointerClick,
  Paperclip,
  Play,
  Plus,
  ShieldAlert,
  Smartphone,
  X,
  Zap,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { api } from "../api";
import { useErrors } from "../errors";
import { clock, duration, timeAgo } from "../lib";

export type View =
  | "home"
  | "new"
  | "sessions"
  | "session"
  | "report"
  | "runs"
  | "run-groups"
  | "quarantine"
  | "tests"
  | "schedules"
  | "analytics"
  | "features"
  | "rules"
  | "knowledge"
  | "settings";

export type Go = (v: View, id?: string) => void;

export const NAV: { view: View; label: string; icon: typeof Home }[] = [
  { view: "home", label: "Home", icon: Home },
  { view: "new", label: "New session", icon: Plus },
  { view: "sessions", label: "Sessions", icon: FlaskConical },
  { view: "runs", label: "Runs", icon: Play },
  { view: "tests", label: "Tests", icon: ListChecks },
  { view: "schedules", label: "Schedules", icon: CalendarClock },
  { view: "analytics", label: "Analytics", icon: Activity },
  { view: "quarantine", label: "Quarantine", icon: ShieldAlert },
  { view: "features", label: "Features", icon: MapIcon },
  { view: "rules", label: "Rules", icon: ClipboardList },
  { view: "knowledge", label: "Knowledge", icon: BookOpen },
];

export const PLATFORMS = [
  { name: "Web", icon: Globe },
  { name: "iOS", icon: Smartphone },
  { name: "Android", icon: Smartphone },
  { name: "macOS", icon: Monitor },
] as const;

export const SUGGESTIONS = [
  {
    icon: Bug,
    title: "Exploratory checkout sweep",
    desc: "Cart, discount, payment, receipt, refund",
    prompt:
      "Explore the checkout flow: add items, apply a discount voucher twice, pay, check the receipt, then refund one item.",
  },
  {
    icon: ShieldAlert,
    title: "Auth hardening pass",
    desc: "Login, lockout, password reset, session expiry",
    prompt:
      "Test sign-in with wrong passwords until lockout, then the password reset flow and whether old sessions survive a password change.",
  },
  {
    icon: Layers,
    title: "Forms and empty states",
    desc: "Invalid input, empty lists, keyboard-only",
    prompt:
      "Sweep every form with empty and malformed input, check empty states, and complete the main form keyboard-only.",
  },
  {
    icon: Zap,
    title: "Regression smoke",
    desc: "The five flows that must never break",
    prompt:
      "Run a regression smoke over login, search, create, edit, and delete on the main entity.",
  },
];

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

type ToolKind =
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
          {step.at && (
            <p className="text-[12.5px] leading-[1.45] text-text-2">{clock(step.at)}</p>
          )}
        </div>
      )}
    </div>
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

export function EmptyState({
  icon: Icon,
  title,
  desc,
  action,
}: {
  icon: typeof Home;
  title: string;
  desc: string;
  action?: ReactNode;
}) {
  return (
    <div className="px-5 py-12 text-center">
      <div className="mx-auto mb-3 grid size-10 place-items-center rounded-card border border-border bg-surface text-text-2">
        <Icon size={18} strokeWidth={1.5} />
      </div>
      <h3>{title}</h3>
      <p className="mb-4 text-[13px] text-text-2">{desc}</p>
      {action}
    </div>
  );
}

export function SkeletonCards({ n = 3 }: { n?: number }) {
  const placeholders = Array.from({ length: n }, (_, i) => `skeleton-${i}`);
  return (
    <div role="status" aria-label="Loading">
      {placeholders.map((key) => (
        <div
          className="pointer-events-none flex min-h-11 w-full items-center gap-3 border-b border-border px-2.5 py-2"
          key={key}
        >
          <div className="h-5 w-5 flex-none rounded-full bg-hover" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="h-[13px] rounded-[5px] bg-hover" style={{ width: "45%" }} />
          </div>
          <div className="h-[13px] rounded-[5px] bg-hover" style={{ width: 72 }} />
        </div>
      ))}
    </div>
  );
}

export interface TabDef {
  id: string;
  label: ReactNode;
  count?: number;
}

/**
 * WAI-ARIA tablist pattern: roving tabIndex (only the selected tab is in the
 * tab order), ArrowLeft/ArrowRight/Home/End move focus and selection
 * (automatic activation), aria-selected tracks the active tab.
 */
export function TabList({
  label,
  tabs,
  value,
  onChange,
  variant = "segmented",
}: {
  label: string;
  tabs: TabDef[];
  value: string;
  onChange: (id: string) => void;
  variant?: "segmented" | "underline";
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const underline = variant === "underline";
  const listClass = underline
    ? "mb-5 flex gap-5 border-b border-border"
    : "mb-4 inline-flex max-w-full flex-wrap gap-0.5 rounded-full border border-border bg-paper p-[3px]";
  const tabClass = underline
    ? "inline-flex items-center gap-1.5 px-0.5 py-2 font-medium text-text-2"
    : "inline-flex h-7 items-center gap-1.5 rounded-full px-[13px] text-[13.5px] font-medium text-text-2";
  const selectedClass = underline
    ? "text-text shadow-[inset_0_-2px_0_var(--text)]"
    : "bg-surface text-text shadow-[0_0_0_1px_var(--border)]";

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };

  return (
    <div className={listClass} role="tablist" aria-label={label}>
      {tabs.map((tab, i) => (
        <button
          type="button"
          key={tab.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1}
          className={`${tabClass} ${value === tab.id ? selectedClass : ""}`}
          onClick={() => onChange(tab.id)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="text-xs text-text-3">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Composer({
  value,
  setValue,
  onSend,
  placeholder,
  busy,
  pill,
  variant = "full",
}: {
  value: string;
  setValue: (v: string) => void;
  onSend: () => void;
  placeholder: string;
  busy?: boolean;
  pill?: ReactNode;
  /** "followup": compact transcript composer — "+" attach, square send. */
  variant?: "full" | "followup";
}) {
  const followup = variant === "followup";
  return (
    <div
      className={
        followup
          ? "rounded-xl border border-border bg-surface px-2.5 pt-2.5 pb-2 shadow-[0_1px_3px_rgba(28,28,26,0.05)]"
          : "rounded-xl border border-border-strong bg-surface px-3 pt-3 pb-2.5 shadow-[0_1px_2px_rgba(28,28,26,0.04),0_8px_24px_rgba(28,28,26,0.05)]"
      }
    >
      <textarea
        value={value}
        placeholder={placeholder}
        rows={followup ? 2 : 3}
        aria-label="Prompt"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSend();
        }}
        className={`w-full resize-y border-0 bg-transparent p-0.5 leading-[1.45] text-text [font:inherit] placeholder:text-text-3 focus:outline-none ${followup ? "mb-0.5 min-h-[30px]" : "mb-1.5 min-h-11"}`}
      />
      <div className="flex items-center gap-2 max-[760px]:gap-1.5">
        <button
          type="button"
          className="grid h-8 w-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-text-2"
          disabled
          aria-label="Attach file — not available"
          title="Not available"
        >
          {followup ? (
            <Plus size={16} strokeWidth={1.5} />
          ) : (
            <Paperclip size={16} strokeWidth={1.5} />
          )}
        </button>
        {!followup && (
          <span className="rounded-full border border-border bg-panel px-2.5 py-[3px] text-[12.5px] font-medium max-[760px]:hidden">
            Explore
          </span>
        )}
        {!followup &&
          (pill ?? (
            <span className="rounded-full border border-border bg-panel px-2.5 py-[3px] text-[12.5px] font-medium text-text-2 max-[760px]:hidden">
              Simulated
            </span>
          ))}
        <span className="flex-1" />
        {!followup && (
          <button
            type="button"
            className="grid h-8 w-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent disabled:hover:text-text-2"
            disabled
            aria-label="Voice input — not available"
            title="Not available"
          >
            <Mic size={16} strokeWidth={1.5} />
          </button>
        )}
        <button
          type="button"
          className={
            followup
              ? "grid size-8 flex-none place-items-center rounded-card bg-hover text-text disabled:cursor-default disabled:text-text-3 disabled:opacity-55"
              : "grid size-8 flex-none place-items-center rounded-full bg-text text-white disabled:cursor-default disabled:opacity-35"
          }
          aria-label="Send"
          disabled={busy || !value.trim()}
          onClick={onSend}
        >
          {busy ? (
            <Loader2 size={16} className="animate-spin" />
          ) : (
            <ArrowUp size={16} strokeWidth={2} />
          )}
        </button>
      </div>
    </div>
  );
}

export function SessionCard({ s, go }: { s: Session; go: Go }) {
  const done = s.steps.filter((x) => x.status === "done").length;
  return (
    <button
      type="button"
      className="flex min-h-11 w-full items-center gap-3 border-b border-border bg-transparent px-2.5 py-2 text-left hover:bg-paper"
      onClick={() => go("session", s.id)}
    >
      <StatusIcon status={s.status} />
      <span className="flex min-w-0 flex-1 items-baseline gap-2.5">
        <strong className="truncate text-sm font-medium">
          {s.title}
          {s.seed && (
            <span className="ml-2 rounded-[6px] border border-border bg-paper px-1.5 align-[2px] text-[11px] font-semibold text-text-2">
              example
            </span>
          )}
        </strong>
        {s.findings.length > 0 && (
          <span className="flex-none whitespace-nowrap text-[12.5px] text-text-2 max-[760px]:hidden">
            {s.findings.length} finding{s.findings.length > 1 ? "s" : ""}
          </span>
        )}
      </span>
      <span className="inline-flex flex-none items-center gap-[7px] whitespace-nowrap text-[12.5px] text-text-2">
        <Globe size={14} strokeWidth={1.5} aria-hidden /> {s.platform} · {timeAgo(s.createdAt)}
        <span className="max-[760px]:hidden">
          {" "}
          · {duration(s.durationSec)} · {done}/{s.steps.length}
        </span>
        <span
          className="grid h-5 w-5 place-items-center rounded-full bg-text text-[10px] font-bold text-white"
          aria-hidden
        >
          {s.platform[0]}
        </span>
      </span>
    </button>
  );
}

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
