import type { Finding, Session, TestCase } from "@fharentic/shared/types";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  FastForward,
  Link2,
  Loader2,
  Maximize,
  Pause,
  Play,
  Rewind,
  Search,
  X,
} from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { SeverityPill, type ToolStep } from "../components/shared";
import { clock, duration } from "../lib";
import { FindingTriage } from "./FindingTriage";

/** TestCase plus the optional link field the server is adding. */
export type LinkedTestCase = TestCase & { linkedFindingIds?: string[] };

/** Session with the real-run evidence fields (now in the shared contract). */
export type RunSession = Session;

function runModeLabel(session: RunSession): string {
  return session.runMode === "real" ? "Real browser run" : "Simulated run";
}

export function linkedFindings(tc: LinkedTestCase, findings: Finding[]): Finding[] {
  const ids = tc.linkedFindingIds ?? [];
  return findings.filter((f) => ids.includes(f.id));
}

function statusPill(kind: string, label: string) {
  return <span className={`status-outline ${kind}`}>{label}</span>;
}

function AgentStatusPill({ status }: { status: Session["status"] }) {
  if (status === "completed")
    return (
      <span className="status-outline finished">
        <Check size={12} strokeWidth={2.5} /> Finished
      </span>
    );
  if (status === "running")
    return (
      <span className="status-outline running">
        <Loader2 size={12} className="spin" /> Running
      </span>
    );
  return (
    <span className="status-outline idle">
      <Pause size={12} strokeWidth={1.5} /> Idle
    </span>
  );
}

function TestCaseStatusPill({ status }: { status: TestCase["status"] }) {
  const map = {
    pass: ["finished", "Passed"],
    fail: ["failed", "Failed"],
    blocked: ["blocked", "Blocked"],
    untested: ["idle", "Needs review"],
  } as const;
  const [kind, label] = map[status];
  return statusPill(kind, label);
}

const SEGMENT_COLORS: Record<string, string> = {
  navigate: "#d8c7a3",
  click: "#7aa5d2",
  type: "#a58bd4",
  observe: "#c9c9c0",
};

function segmentKind(step: ToolStep): string {
  if (step.tool === "navigate" || step.tool === "click" || step.tool === "type") return step.tool;
  return "observe";
}

function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/**
 * Evidence player: real <video> when the server captured one, honest
 * no-recording panel otherwise. Segmented action timeline plus numbered
 * Steps / Problems marker rows; markers and log rows seek the video.
 */
export function EvidencePanel({ session, steps }: { session: RunSession; steps: ToolStep[] }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [viewport, setViewport] = useState("desktop");
  const video = session.video ?? null;
  const durationSec = video?.durationSec || session.durationSec || 0;
  const target =
    session.targetUrl ??
    steps.find((s) => s.tool === "navigate" && s.target)?.target ??
    steps[0]?.target;
  const problems = steps.filter((s) => s.problem || s.status === "failed");

  const seekMs = (offsetMs: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = offsetMs / 1000;
    setCurrent(offsetMs / 1000);
    void el.play?.().catch?.(() => {});
  };
  const offsetOf = (s: ToolStep, i: number) =>
    s.offsetMs ??
    (durationSec > 0 ? (i / Math.max(1, steps.length)) * durationSec * 1000 : i * 1000);
  const pct = (offsetMs: number) =>
    durationSec > 0 ? Math.min(100, Math.max(0, (offsetMs / (durationSec * 1000)) * 100)) : 0;

  return (
    <div>
      <div className="replay">
        <div className="replay-bar">
          <span className="replay-url mono">
            {target ?? `${session.platform} · simulated target`}
          </span>
          <label className="viewport-select">
            Viewport
            <select
              aria-label="Viewport"
              value={viewport}
              onChange={(e) => setViewport(e.target.value)}
            >
              <option value="desktop">Desktop</option>
              <option value="tablet">Tablet</option>
              <option value="mobile">Mobile</option>
            </select>
          </label>
        </div>
        <div
          className={`replay-frame viewport-${viewport} ${video?.url ? "" : "no-video"}`}
          ref={frameRef}
        >
          {video?.url ? (
            // biome-ignore lint/a11y/useMediaCaption: browser screen recording has no audio track to caption
            <video
              ref={videoRef}
              src={video.url}
              preload="metadata"
              playsInline
              aria-label="Run recording"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onTimeUpdate={(e) => setCurrent(e.currentTarget.currentTime)}
            />
          ) : (
            <>
              <Play size={22} strokeWidth={1.5} />
              <span>
                {session.runMode === "real"
                  ? "No recording captured for this run."
                  : "No recording — simulated run, no browser video was captured."}
              </span>
            </>
          )}
        </div>
        {video?.url && (
          <div className="video-controls">
            <button
              type="button"
              className="icon-btn"
              aria-label={playing ? "Pause" : "Play"}
              onClick={() => {
                const el = videoRef.current;
                if (!el) return;
                if (el.paused) void el.play();
                else el.pause();
              }}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Back 5 seconds"
              onClick={() => seekMs(Math.max(0, current * 1000 - 5000))}
            >
              <Rewind size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Forward 5 seconds"
              onClick={() => seekMs(current * 1000 + 5000)}
            >
              <FastForward size={15} strokeWidth={1.5} />
            </button>
            <span className="meta mono">
              {fmtTime(current)} / {fmtTime(durationSec)}
            </span>
            <span className="spacer" />
            <label className="viewport-select">
              Speed
              <select
                aria-label="Playback speed"
                defaultValue="1"
                onChange={(e) => {
                  if (videoRef.current) videoRef.current.playbackRate = Number(e.target.value);
                }}
              >
                <option value="0.5">0.5×</option>
                <option value="1">1×</option>
                <option value="1.5">1.5×</option>
                <option value="2">2×</option>
              </select>
            </label>
            <button
              type="button"
              className="icon-btn"
              aria-label="Fullscreen"
              onClick={() => void frameRef.current?.requestFullscreen?.().catch?.(() => {})}
            >
              <Maximize size={15} strokeWidth={1.5} />
            </button>
          </div>
        )}
        <div className="replay-track">
          {steps.map((s, i) => {
            const start = offsetOf(s, i);
            const end = i + 1 < steps.length ? offsetOf(steps[i + 1], i + 1) : durationSec * 1000;
            return (
              <button
                type="button"
                key={s.id}
                aria-label={`Seek to ${s.action ?? s.label}`}
                style={{
                  background: SEGMENT_COLORS[segmentKind(s)],
                  flexGrow: Math.max(1, end - start),
                }}
                title={s.action ?? s.label}
                onClick={() => seekMs(start)}
              />
            );
          })}
        </div>
        <div className="replay-legend">
          {Object.entries(SEGMENT_COLORS).map(([kind, color]) => (
            <span key={kind}>
              <i style={{ background: color }} /> {kind[0].toUpperCase() + kind.slice(1)}
            </span>
          ))}
          <span className="spacer" />
          <span>{runModeLabel(session)}</span>
        </div>
        <div className="marker-row">
          <span className="marker-label">Steps</span>
          <span className="marker-track">
            {steps.map((s, i) => (
              <button
                type="button"
                key={s.id}
                className="step-marker"
                style={{ left: `${pct(offsetOf(s, i))}%` }}
                aria-label={`Step ${i + 1}: ${s.action ?? s.label}`}
                title={s.action ?? s.label}
                onClick={() => seekMs(offsetOf(s, i))}
              >
                {i + 1}
              </button>
            ))}
          </span>
        </div>
        <div className="marker-row">
          <span className="marker-label">Problems</span>
          <span className="marker-track">
            {problems.map((s) => {
              const i = steps.indexOf(s);
              return (
                <button
                  type="button"
                  key={s.id}
                  className="problem-marker"
                  style={{ left: `${pct(offsetOf(s, i))}%` }}
                  aria-label={`Problem: ${s.action ?? s.label}`}
                  title={s.action ?? s.label}
                  onClick={() => seekMs(offsetOf(s, i))}
                />
              );
            })}
            {problems.length === 0 && <span className="meta">none</span>}
          </span>
        </div>
      </div>
      <ActivityLog session={session} steps={steps} onSeek={video?.url ? seekMs : undefined} />
    </div>
  );
}

interface LogEntry {
  id: string;
  at: string | null;
  type: "ACTION" | "THOUGHT" | "PROMPT";
  message: string;
  detail?: string;
  offsetMs?: number;
}

function activityEntries(session: RunSession, steps: ToolStep[]): LogEntry[] {
  const rest: LogEntry[] = [
    ...steps.map((s) => ({
      id: `step-${s.id}`,
      at: s.at,
      type: "ACTION" as const,
      message: s.action ?? s.label,
      detail: [s.target && `Target: ${s.target}`, s.value && `Value: ${s.value}`, s.result]
        .filter(Boolean)
        .join(" · "),
      offsetMs: s.offsetMs,
    })),
    ...session.messages.map((m) => ({
      id: `msg-${m.id}`,
      at: m.at,
      type: m.role === "user" ? ("PROMPT" as const) : ("THOUGHT" as const),
      message: m.text,
    })),
  ].sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
  return [
    {
      id: "prompt",
      at: session.createdAt,
      type: "PROMPT",
      message: session.prompt || session.charter,
      offsetMs: 0,
    },
    ...rest,
  ];
}

function ActivityLog({
  session,
  steps,
  onSeek,
}: {
  session: RunSession;
  steps: ToolStep[];
  onSeek?: (offsetMs: number) => void;
}) {
  const [sub, setSub] = useState<"activity" | "console" | "network">("activity");
  const [openId, setOpenId] = useState<string | null>(null);
  const consoleLogs = session.consoleLogs ?? [];
  const networkLogs = session.networkLogs ?? [];
  const tabs = [
    { id: "activity" as const, label: "Activity", count: undefined },
    { id: "console" as const, label: "Console", count: consoleLogs.length },
    { id: "network" as const, label: "Network", count: networkLogs.length },
  ];
  return (
    <div>
      <div className="sub-tabs" role="tablist" aria-label="Run logs">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={sub === t.id}
            className={`pane-tab ${sub === t.id ? "selected" : ""}`}
            onClick={() => setSub(t.id)}
          >
            {t.label}
            {t.count !== undefined && <span className="seg-count">{t.count}</span>}
          </button>
        ))}
      </div>
      {sub === "console" &&
        (consoleLogs.length === 0 ? (
          <p className="meta pane-empty">
            No console logs —{" "}
            {session.runMode === "real"
              ? "nothing was captured."
              : "simulated run, nothing was captured from a real browser."}
          </p>
        ) : (
          <div className="console-list">
            {consoleLogs.map((log) => (
              <div className="console-row" key={log.id}>
                <span className={`console-level level-${log.level.toLowerCase()}`}>
                  {log.level}
                </span>
                <span className="console-text mono">{log.text}</span>
                <span className="meta mono">{clock(log.at)}</span>
                {onSeek && log.offsetMs !== undefined && (
                  <button
                    type="button"
                    className="jump-btn"
                    onClick={() => onSeek(log.offsetMs as number)}
                  >
                    Jump
                  </button>
                )}
              </div>
            ))}
          </div>
        ))}
      {sub === "network" &&
        (networkLogs.length === 0 ? (
          <p className="meta pane-empty">
            No network logs —{" "}
            {session.runMode === "real"
              ? "nothing was captured."
              : "simulated run, nothing was captured from a real browser."}
          </p>
        ) : (
          <table className="log-table network-table">
            <thead>
              <tr>
                <th>Method</th>
                <th>URL</th>
                <th className="num">Status</th>
                <th className="num">Duration</th>
                <th aria-label="Jump" />
              </tr>
            </thead>
            <tbody>
              {networkLogs.map((log) => (
                <tr key={log.id}>
                  <td>
                    <span className="log-type">{log.method}</span>
                  </td>
                  <td className="log-message mono" title={log.url}>
                    {log.url}
                  </td>
                  <td className={`num ${log.status !== null && log.status >= 400 ? "red" : ""}`}>
                    {log.status ?? "—"}
                  </td>
                  <td className="num meta">{log.durationMs}ms</td>
                  <td className="num">
                    {onSeek && log.offsetMs !== undefined && (
                      <button
                        type="button"
                        className="jump-btn"
                        onClick={() => onSeek(log.offsetMs as number)}
                      >
                        Jump
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      {sub === "activity" && (
        <table className="log-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Type</th>
              <th>Message</th>
              <th aria-label="Expand" />
            </tr>
          </thead>
          <tbody>
            {activityEntries(session, steps).map((e) => (
              <Fragment key={e.id}>
                <tr>
                  <td className="mono log-time">{e.at ? clock(e.at) : "—"}</td>
                  <td>
                    <span className="log-type">{e.type}</span>
                  </td>
                  <td className="log-message">{e.message}</td>
                  <td className="num">
                    {(e.detail || (onSeek && e.offsetMs !== undefined)) && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Details for ${e.message}`}
                        aria-expanded={openId === e.id}
                        onClick={() => setOpenId(openId === e.id ? null : e.id)}
                      >
                        <ChevronRight
                          size={14}
                          strokeWidth={1.5}
                          className={openId === e.id ? "rot90" : ""}
                        />
                      </button>
                    )}
                  </td>
                </tr>
                {openId === e.id && (
                  <tr>
                    <td colSpan={4} className="log-detail">
                      {e.detail && <span className="mono">{e.detail} </span>}
                      {onSeek && e.offsetMs !== undefined && (
                        <button
                          type="button"
                          className="jump-btn"
                          onClick={() => onSeek(e.offsetMs as number)}
                        >
                          Jump to this moment
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function DetailMeta({
  left,
  index,
  total,
  onPrev,
  onNext,
}: {
  left: React.ReactNode;
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="detail-meta">
      <span className="detail-meta-left">{left}</span>
      <span className="spacer" />
      <button
        type="button"
        className="btn-outline-sm"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(window.location.href);
            setCopied(true);
            setTimeout(() => setCopied(false), 1600);
          } catch {
            setCopied(false);
          }
        }}
      >
        <Link2 size={13} strokeWidth={1.5} /> {copied ? "Copied" : "Copy link"}
      </button>
      <span className="meta">
        {index + 1} of {total}
      </span>
      <button
        type="button"
        className="icon-btn"
        aria-label="Previous"
        disabled={!onPrev}
        onClick={onPrev}
      >
        <ChevronLeft size={15} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label="Next"
        disabled={!onNext}
        onClick={onNext}
      >
        <ChevronRight size={15} strokeWidth={1.5} />
      </button>
    </div>
  );
}

export function AgentDetail({
  session,
  steps,
  index,
  total,
  onPrev,
  onNext,
}: {
  session: RunSession;
  steps: ToolStep[];
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const passed = session.testCases.filter((t) => t.status === "pass").length;
  return (
    <div className="pane-detail">
      <DetailMeta
        left={<AgentStatusPill status={session.status} />}
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className="pane-detail-title">{session.title}</h2>
      <p className="pane-detail-sub">
        {duration(session.durationSec)} · {session.providerName} · {session.model} ·{" "}
        {runModeLabel(session)}
      </p>
      <h3 className="pane-section">Summary</h3>
      <p className="pane-prose">{session.summary || "Run has not finished yet."}</p>
      <p className="pane-passed">
        <Check size={14} strokeWidth={2.5} /> Passed ({passed})
      </p>
      <h3 className="pane-section">Run detail</h3>
      <EvidencePanel session={session} steps={steps} />
    </div>
  );
}

export function TestCaseDetail({
  session,
  steps,
  testCase,
  findings,
  index,
  total,
  onPrev,
  onNext,
  onOpenFinding,
}: {
  session: RunSession;
  steps: ToolStep[];
  testCase: LinkedTestCase;
  findings: Finding[];
  index: number;
  total: number;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenFinding: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const linked = linkedFindings(testCase, findings).filter((f) =>
    f.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const first = linked[0];
  return (
    <div className="pane-detail">
      <DetailMeta
        left={<TestCaseStatusPill status={testCase.status} />}
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className="pane-detail-title">{testCase.title}</h2>
      <p className="pane-prose">{testCase.note || "No description recorded for this test case."}</p>
      <h3 className="pane-section">Result</h3>
      {first ? (
        <div className="result-grid">
          <div>
            <span className="step-key">Expected</span>
            <p>{first.expected || "—"}</p>
          </div>
          <div>
            <span className="step-key">Actual</span>
            <p>{first.actual || "—"}</p>
          </div>
        </div>
      ) : (
        <p className="pane-prose muted">
          {testCase.status === "pass"
            ? "Passed — no linked finding, so no expected/actual pair was recorded."
            : "No linked finding yet, so no expected/actual pair was recorded."}
        </p>
      )}
      <h3 className="pane-section">Steps</h3>
      <ol className="numbered-steps">
        {steps.map((s) => (
          <li key={s.id}>{s.action ?? s.label}</li>
        ))}
      </ol>
      <h3 className="pane-section">Evidence</h3>
      <EvidencePanel session={session} steps={steps} />
      <h3 className="pane-section">Findings</h3>
      <div className="search-input pane-search">
        <Search size={15} strokeWidth={1.5} />
        <input
          placeholder="Search linked findings…"
          value={query}
          aria-label="Search linked findings"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {linked.length === 0 ? (
        <p className="meta pane-empty">No findings linked to this test case.</p>
      ) : (
        linked.map((f) => (
          <button
            type="button"
            key={f.id}
            className="card finding-row"
            onClick={() => onOpenFinding(f.id)}
          >
            <SeverityPill severity={f.severity} />
            <span className="finding-row-title">{f.title}</span>
            <span className="meta">
              {f.area} · {f.status}
            </span>
          </button>
        ))
      )}
    </div>
  );
}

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
  const reproLines = finding.repro
    .split("\n")
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
  return (
    <div className="pane-detail">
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
            <span className="meta">Finding</span>
            <span className="meta">Severity: {finding.severity}</span>
          </>
        }
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className="pane-detail-title">{finding.title}</h2>
      <p className="pane-prose">{finding.description}</p>
      <h3 className="pane-section">Triage</h3>
      <div className="row-gap">
        <button
          type="button"
          className="btn-outline-sm"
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
        <label className="status-select">
          Status
          <select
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
            className="btn-outline-sm"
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
      <h3 className="pane-section">Expected / actual</h3>
      <div className="result-grid">
        <div>
          <span className="step-key">Expected</span>
          <p>{finding.expected || "—"}</p>
        </div>
        <div>
          <span className="step-key">Actual</span>
          <p>{finding.actual || "—"}</p>
        </div>
      </div>
      <h3 className="pane-section">Steps to reproduce</h3>
      {reproLines.length > 0 ? (
        <ol className="numbered-steps">
          {reproLines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: repro lines have no stable id
            <li key={i}>{line}</li>
          ))}
        </ol>
      ) : (
        <p className="pane-prose muted">No reproduction steps recorded.</p>
      )}
      {finding.evidence && (
        <p className="pane-prose">
          <span className="step-key">Evidence</span> {finding.evidence}
        </p>
      )}
      <h3 className="pane-section">Evidence replay</h3>
      <EvidencePanel session={session} steps={steps} />
    </div>
  );
}

export function DetailTabChip({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <span className="pane-tab selected detail-chip">
      {label}
      <button
        type="button"
        className="chip-close"
        aria-label={`Close ${label} tab`}
        onClick={onClose}
      >
        <X size={13} strokeWidth={1.5} />
      </button>
    </span>
  );
}

export function TestCaseStatusIcon({ status }: { status: TestCase["status"] }) {
  if (status === "pass")
    return (
      <span className="status-icon done" role="img" aria-label="Passed">
        <Check size={12} strokeWidth={3} />
      </span>
    );
  if (status === "fail")
    return (
      <span className="status-icon failed" role="img" aria-label="Failed">
        <X size={15} strokeWidth={1.5} />
      </span>
    );
  if (status === "blocked")
    return (
      <span className="status-icon running" role="img" aria-label="Blocked">
        <Pause size={14} strokeWidth={1.5} />
      </span>
    );
  return (
    <span className="status-icon" role="img" aria-label="Untested">
      <Circle size={15} strokeWidth={1.5} />
    </span>
  );
}
