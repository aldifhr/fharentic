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

export function StatusPill({ status }: { status: Session["status"] }) {
  return <span className={`pill pill-${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
}

/** Outline circle / lime check status mark, as in plain session rows. */
export function StatusIcon({ status }: { status: Session["status"] }) {
  if (status === "completed")
    return (
      <span className="status-icon done" role="img" aria-label="Completed">
        <Check size={12} strokeWidth={3} />
      </span>
    );
  if (status === "running")
    return (
      <span className="status-icon running" role="img" aria-label="Running">
        <Loader2 size={16} strokeWidth={1.5} className="spin" />
      </span>
    );
  if (status === "failed")
    return (
      <span className="status-icon failed" role="img" aria-label="Failed">
        <X size={16} strokeWidth={1.5} />
      </span>
    );
  return (
    <span className="status-icon" role="img" aria-label={status}>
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
export function StepRow({ step }: { step: ToolStep }) {
  const [open, setOpen] = useState(false);
  const Icon = step.tool ? TOOL_ICONS[step.tool] : Play;
  const label = step.action ?? step.label;
  return (
    <div className="step">
      <button
        type="button"
        className="step-head"
        aria-expanded={open}
        aria-label={`${label} (${step.status})`}
        onClick={() => setOpen(!open)}
      >
        <Icon size={14} strokeWidth={1.5} aria-hidden />
        <span className="step-label">{label}</span>
        {step.status === "running" && (
          <Loader2 size={13} strokeWidth={1.5} className="spin" aria-hidden />
        )}
        {step.status === "failed" && <X size={13} strokeWidth={1.5} className="red" aria-hidden />}
        <ChevronRight size={14} strokeWidth={1.5} className={open ? "rot90" : ""} aria-hidden />
      </button>
      {open && (
        <div className="step-detail">
          {step.target && (
            <p>
              <span className="step-key">Target</span> <code>{step.target}</code>
            </p>
          )}
          {step.value && (
            <p>
              <span className="step-key">Value</span> <code>{step.value}</code>
            </p>
          )}
          {step.result && (
            <p>
              <span className="step-key">Result</span> {step.result}
            </p>
          )}
          {!step.result && step.detail && <p>{step.detail}</p>}
          {step.tool === "screenshot" && (
            <div className="shot-placeholder">Simulated run — no screenshot captured</div>
          )}
          {step.at && <p className="meta">{clock(step.at)}</p>}
        </div>
      )}
    </div>
  );
}

export function SeverityPill({ severity }: { severity: string }) {
  return (
    <span className={`pill pill-sev-${severity}`}>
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
    <div className="empty">
      <div className="empty-tile">
        <Icon size={18} strokeWidth={1.5} />
      </div>
      <h3>{title}</h3>
      <p>{desc}</p>
      {action}
    </div>
  );
}

export function SkeletonCards({ n = 3 }: { n?: number }) {
  const placeholders = Array.from({ length: n }, (_, i) => `skeleton-${i}`);
  return (
    <div role="status" aria-label="Loading">
      {placeholders.map((key) => (
        <div className="session-card skeleton" key={key}>
          <div className="sk sk-thumb" />
          <div className="sk-lines">
            <div className="sk" style={{ width: "45%" }} />
          </div>
          <div className="sk" style={{ width: 72 }} />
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
  className = "segmented",
  tabClassName = "seg",
}: {
  label: string;
  tabs: TabDef[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
  tabClassName?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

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
    <div className={className} role="tablist" aria-label={label}>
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
          className={value === tab.id ? `${tabClassName} selected` : tabClassName}
          onClick={() => onChange(tab.id)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="seg-count">{tab.count}</span>}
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
    <div className={`composer ${followup ? "composer-followup" : ""}`}>
      <textarea
        value={value}
        placeholder={placeholder}
        rows={followup ? 2 : 3}
        aria-label="Prompt"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSend();
        }}
      />
      <div className="composer-bar">
        <button
          type="button"
          className="icon-btn"
          disabled
          aria-label="Attach file — belum tersedia"
          title="Belum tersedia"
        >
          {followup ? (
            <Plus size={16} strokeWidth={1.5} />
          ) : (
            <Paperclip size={16} strokeWidth={1.5} />
          )}
        </button>
        {!followup && <span className="mode-pill">Explore</span>}
        {!followup && (pill ?? <span className="mode-pill muted-pill">Simulated</span>)}
        <span className="spacer" />
        {!followup && (
          <button
            type="button"
            className="icon-btn"
            disabled
            aria-label="Voice input — belum tersedia"
            title="Belum tersedia"
          >
            <Mic size={16} strokeWidth={1.5} />
          </button>
        )}
        <button
          type="button"
          className={`send-btn ${followup ? "send-square" : ""}`}
          aria-label="Send"
          disabled={busy || !value.trim()}
          onClick={onSend}
        >
          {busy ? <Loader2 size={16} className="spin" /> : <ArrowUp size={16} strokeWidth={2} />}
        </button>
      </div>
    </div>
  );
}

export function SessionCard({ s, go }: { s: Session; go: Go }) {
  const done = s.steps.filter((x) => x.status === "done").length;
  return (
    <button type="button" className="session-card" onClick={() => go("session", s.id)}>
      <StatusIcon status={s.status} />
      <span className="session-main">
        <strong>
          {s.title}
          {s.seed && <span className="seed-tag">example</span>}
        </strong>
        {s.findings.length > 0 && (
          <span className="session-findings">
            {s.findings.length} finding{s.findings.length > 1 ? "s" : ""}
          </span>
        )}
      </span>
      <span className="session-side">
        <Globe size={14} strokeWidth={1.5} aria-hidden /> {s.platform} · {timeAgo(s.createdAt)}
        <span className="session-side-extra">
          {" "}
          · {duration(s.durationSec)} · {done}/{s.steps.length}
        </span>
        <span className="avatar-tile" aria-hidden>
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
    <div className="card finding">
      <button
        type="button"
        className="finding-head"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <SeverityPill severity={f.severity} />
        <strong>{f.title}</strong>
        <span className="meta">
          {f.area} · {f.status}
        </span>
        <ChevronDown size={15} className={open ? "rot" : ""} />
      </button>
      {open && (
        <div className="finding-body">
          <p>{f.description}</p>
          <h4>Steps to reproduce</h4>
          <pre>{f.repro}</pre>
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
          <div className="row-gap">
            {f.status !== "quarantined" && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void setStatus("quarantined")}
              >
                Quarantine
              </button>
            )}
            {f.status !== "resolved" && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => void setStatus("resolved")}
              >
                Mark resolved
              </button>
            )}
            {f.status !== "open" && (
              <button type="button" className="btn-ghost" onClick={() => void setStatus("open")}>
                Reopen
              </button>
            )}
            <span className="meta">session {sessionId}</span>
          </div>
        </div>
      )}
    </div>
  );
}
