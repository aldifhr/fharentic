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

const ICON_BTN =
  "grid size-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-[0.45] disabled:hover:bg-transparent disabled:hover:text-text-2";
const BTN_OUTLINE_SM =
  "inline-flex h-[29px] items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-border bg-surface px-[11px] text-[13px] font-medium text-text no-underline hover:bg-paper";
const META = "text-[12.5px] leading-[1.45] text-text-2";
const MONO = "font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]";
const PANE_TAB =
  "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-[11px] text-[13.5px] font-medium hover:bg-hover";
const STATUS_OUTLINE =
  "inline-flex h-6 items-center gap-[5px] whitespace-nowrap rounded-full border bg-surface px-[9px] text-xs font-semibold";
const STATUS_TONE: Record<string, string> = {
  finished: "border-[#bfe3cf] text-[#2e9e5b]",
  failed: "border-[#f0c4c2] text-[#b3261e]",
  blocked: "border-[#ecd9b8] text-amber",
  running: "border-[#ecd9b8] text-amber",
  idle: "border-border-strong text-[#8a8a82]",
};
const LOG_TABLE =
  "min-w-0 text-[13px] [&_th]:px-2 [&_th]:py-[7px] [&_td]:h-8 [&_td]:px-2 [&_td]:py-0 [&_td]:align-middle";
const SEARCH_BOX =
  "mb-1.5 flex h-[38px] items-center gap-[9px] rounded-card border border-border bg-surface px-3 text-text-2";
const SEARCH_INPUT = "min-w-0 flex-1 border-0 bg-transparent [font:inherit] focus:outline-none";
const FINDING_ROW =
  "mb-2 flex w-full items-center gap-2.5 rounded-card border border-border bg-surface px-3.5 py-3 text-left hover:bg-panel";
const FINDING_ROW_TITLE =
  "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold";
const PANE_DETAIL =
  "overflow-y-auto px-6 pt-[18px] pb-7 max-[760px]:px-4 max-[760px]:pt-4 max-[760px]:pb-6";
const PANE_DETAIL_TITLE =
  "mt-0 mb-1.5 text-xl font-semibold leading-[1.3] tracking-[-0.02em]";
const PANE_SECTION = "mt-[22px] mb-2 text-[15px] font-semibold";
const PANE_PROSE =
  "whitespace-pre-wrap text-sm leading-[1.6] text-text-2 [overflow-wrap:anywhere]";
const RESULT_P = "mt-1 mb-0 text-sm leading-[1.55] text-text-2 [overflow-wrap:anywhere]";

function runModeLabel(session: RunSession): string {
  return session.runMode === "real" ? "Real browser run" : "Simulated run";
}

export function linkedFindings(tc: LinkedTestCase, findings: Finding[]): Finding[] {
  const ids = tc.linkedFindingIds ?? [];
  return findings.filter((f) => ids.includes(f.id));
}

function statusPill(kind: string, label: string) {
  return <span className={`${STATUS_OUTLINE} ${STATUS_TONE[kind] ?? "border-border-strong text-text-2"}`}>{label}</span>;
}

function AgentStatusPill({ status }: { status: Session["status"] }) {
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
      <div>
        <div className="flex items-center gap-3 rounded-t-card border border-b-0 border-border bg-paper px-3 py-1.5">
          <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-xs text-text-2">
            {target ??
              (session.runMode === "real"
                ? `${session.platform} · no target URL`
                : `${session.platform} · simulated target`)}
          </span>
          <label className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-text-2">
            Viewport
            <select
              className="h-[26px] rounded-[6px] border border-border bg-surface px-1.5 text-[12.5px] text-text [font-family:inherit] [font-weight:inherit]"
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
          className={`mx-auto flex flex-col items-center justify-center gap-2.5 overflow-hidden border border-border p-5 text-center text-[13px] text-text-3 ${
            viewport === "tablet"
              ? "aspect-[4/3] w-3/4"
              : viewport === "mobile"
                ? "aspect-[9/16] max-h-[520px] w-[42%]"
                : "aspect-video w-full"
          } ${video?.url ? "bg-[#101010]" : "border-dashed bg-paper"}`}
          ref={frameRef}
        >
          {video?.url ? (
            // biome-ignore lint/a11y/useMediaCaption: browser screen recording has no audio track to caption
            <video
              className="h-full w-full bg-[#101010] object-contain"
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
          <div className="flex items-center gap-1 border border-t-0 border-border bg-surface px-2 py-1">
            <button
              type="button"
              className={ICON_BTN}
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
              className={ICON_BTN}
              aria-label="Back 5 seconds"
              onClick={() => seekMs(Math.max(0, current * 1000 - 5000))}
            >
              <Rewind size={15} strokeWidth={1.5} />
            </button>
            <button
              type="button"
              className={ICON_BTN}
              aria-label="Forward 5 seconds"
              onClick={() => seekMs(current * 1000 + 5000)}
            >
              <FastForward size={15} strokeWidth={1.5} />
            </button>
            <span className={`${META} ${MONO}`}>
              {fmtTime(current)} / {fmtTime(durationSec)}
            </span>
            <span className="flex-1" />
            <label className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-text-2">
              Speed
              <select
                className="h-[26px] rounded-[6px] border border-border bg-surface px-1.5 text-[12.5px] text-text [font-family:inherit] [font-weight:inherit]"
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
              className={ICON_BTN}
              aria-label="Fullscreen"
              onClick={() => void frameRef.current?.requestFullscreen?.().catch?.(() => {})}
            >
              <Maximize size={15} strokeWidth={1.5} />
            </button>
          </div>
        )}
        <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
          {steps.map((s, i) => {
            const start = offsetOf(s, i);
            const end = i + 1 < steps.length ? offsetOf(steps[i + 1], i + 1) : durationSec * 1000;
            return (
              <button
                type="button"
                key={s.id}
                className="min-w-[6px] rounded-[2px] p-0"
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
        <div className="mt-2 flex flex-wrap items-center gap-3.5 text-xs text-text-2">
          {Object.entries(SEGMENT_COLORS).map(([kind, color]) => (
            <span key={kind}>
              <i className="mr-[5px] inline-block size-[9px] rounded-[2px]" style={{ background: color }} />{" "}
              {kind[0].toUpperCase() + kind.slice(1)}
            </span>
          ))}
          <span className="flex-1" />
          <span>{runModeLabel(session)}</span>
        </div>
        <div className="mt-2 flex items-center gap-2.5">
          <span className="shrink-0 grow-0 basis-[58px] text-xs font-semibold text-text-2">
            Steps
          </span>
          <span className="relative h-5 flex-1">
            {steps.map((s, i) => (
              <button
                type="button"
                key={s.id}
                className="absolute top-0 grid size-[18px] -translate-x-1/2 place-items-center rounded-full border border-border-strong bg-surface p-0 text-[10px] font-bold text-text-2 hover:bg-lime-tint hover:text-text"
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
        <div className="mt-2 flex items-center gap-2.5">
          <span className="shrink-0 grow-0 basis-[58px] text-xs font-semibold text-text-2">
            Problems
          </span>
          <span className="relative h-5 flex-1">
            {problems.map((s) => {
              const i = steps.indexOf(s);
              return (
                <button
                  type="button"
                  key={s.id}
                  className="absolute top-1 size-[11px] -translate-x-1/2 rounded-full border-2 border-surface bg-red p-0"
                  style={{ left: `${pct(offsetOf(s, i))}%` }}
                  aria-label={`Problem: ${s.action ?? s.label}`}
                  title={s.action ?? s.label}
                  onClick={() => seekMs(offsetOf(s, i))}
                />
              );
            })}
            {problems.length === 0 && <span className={META}>none</span>}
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
      <div
        className="mt-[18px] mb-2 flex gap-0.5 border-b border-border pb-1.5"
        role="tablist"
        aria-label="Run logs"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={sub === t.id}
            className={`${PANE_TAB} ${sub === t.id ? "bg-hover text-text" : "text-text-2"}`}
            onClick={() => setSub(t.id)}
          >
            {t.label}
            {t.count !== undefined && <span>{t.count}</span>}
          </button>
        ))}
      </div>
      {sub === "console" &&
        (consoleLogs.length === 0 ? (
          <p className={`${META} px-0.5 py-2.5`}>
            No console logs —{" "}
            {session.runMode === "real"
              ? "nothing was captured."
              : "simulated run, nothing was captured from a real browser."}
          </p>
        ) : (
          <div className="flex flex-col">
            {consoleLogs.map((log) => {
              const level = log.level.toLowerCase();
              const levelTone =
                level === "error"
                  ? "text-[#b3261e]"
                  : level === "warn" || level === "warning"
                    ? "text-amber"
                    : "text-text-2";
              return (
                <div
                  className="flex min-h-[32px] items-baseline gap-2.5 border-b border-border px-2 py-1.5 text-[13px]"
                  key={log.id}
                >
                  <span
                    className={`shrink-0 grow-0 basis-[52px] text-[11px] font-bold uppercase tracking-[0.04em] ${levelTone}`}
                  >
                    {log.level}
                  </span>
                  <span className={`${MONO} min-w-0 flex-1 [overflow-wrap:anywhere]`}>
                    {log.text}
                  </span>
                  <span className={`${META} ${MONO}`}>{clock(log.at)}</span>
                  {onSeek && log.offsetMs !== undefined && (
                    <button
                      type="button"
                      className="whitespace-nowrap px-1.5 py-0.5 text-xs font-semibold text-green hover:underline"
                      onClick={() => onSeek(log.offsetMs as number)}
                    >
                      Jump
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      {sub === "network" &&
        (networkLogs.length === 0 ? (
          <p className={`${META} px-0.5 py-2.5`}>
            No network logs —{" "}
            {session.runMode === "real"
              ? "nothing was captured."
              : "simulated run, nothing was captured from a real browser."}
          </p>
        ) : (
          <table className={LOG_TABLE}>
            <thead>
              <tr>
                <th>Method</th>
                <th>URL</th>
                <th className="text-right">Status</th>
                <th className="text-right">Duration</th>
                <th aria-label="Jump" />
              </tr>
            </thead>
            <tbody>
              {networkLogs.map((log) => (
                <tr key={log.id}>
                  <td>
                    <span className="text-[11px] font-bold tracking-[0.04em] text-text-2">
                      {log.method}
                    </span>
                  </td>
                  <td
                    className={`max-w-[420px] overflow-hidden text-ellipsis whitespace-nowrap max-[760px]:max-w-[150px] ${MONO}`}
                    title={log.url}
                  >
                    {log.url}
                  </td>
                  <td
                    className={`text-right ${log.status !== null && log.status >= 400 ? "text-red" : ""}`}
                  >
                    {log.status ?? "—"}
                  </td>
                  <td className={`${META} text-right`}>{log.durationMs}ms</td>
                  <td className="text-right">
                    {onSeek && log.offsetMs !== undefined && (
                      <button
                        type="button"
                        className="whitespace-nowrap px-1.5 py-0.5 text-xs font-semibold text-green hover:underline"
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
        <table className={LOG_TABLE}>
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
                  <td className="whitespace-nowrap font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-xs text-text-2">
                    {e.at ? clock(e.at) : "—"}
                  </td>
                  <td>
                    <span className="text-[11px] font-bold tracking-[0.04em] text-text-2">
                      {e.type}
                    </span>
                  </td>
                  <td className="max-w-[420px] overflow-hidden text-ellipsis whitespace-nowrap max-[760px]:max-w-[150px]">
                    {e.message}
                  </td>
                  <td className="text-right">
                    {(e.detail || (onSeek && e.offsetMs !== undefined)) && (
                      <button
                        type="button"
                        className={ICON_BTN}
                        aria-label={`Details for ${e.message}`}
                        aria-expanded={openId === e.id}
                        onClick={() => setOpenId(openId === e.id ? null : e.id)}
                      >
                        <ChevronRight
                          size={14}
                          strokeWidth={1.5}
                          className={openId === e.id ? "rotate-90" : ""}
                        />
                      </button>
                    )}
                  </td>
                </tr>
                {openId === e.id && (
                  <tr>
                    <td
                      colSpan={4}
                      className="whitespace-normal p-2 text-xs text-text-2 [overflow-wrap:anywhere]"
                    >
                      {e.detail && <span className={MONO}>{e.detail} </span>}
                      {onSeek && e.offsetMs !== undefined && (
                        <button
                          type="button"
                          className="whitespace-nowrap px-1.5 py-0.5 text-xs font-semibold text-green hover:underline"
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
    <div className="mb-3.5 flex items-center gap-2">
      <span className="inline-flex flex-wrap items-center gap-2">{left}</span>
      <span className="flex-1" />
      <button
        type="button"
        className={BTN_OUTLINE_SM}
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
      <span className={META}>
        {index + 1} of {total}
      </span>
      <button
        type="button"
        className={ICON_BTN}
        aria-label="Previous"
        disabled={!onPrev}
        onClick={onPrev}
      >
        <ChevronLeft size={15} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className={ICON_BTN}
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
    <div className={PANE_DETAIL}>
      <DetailMeta
        left={<AgentStatusPill status={session.status} />}
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className={PANE_DETAIL_TITLE}>{session.title}</h2>
      <p className="mb-1 text-[13px] text-text-2">
        {duration(session.durationSec)} · {session.providerName} · {session.model} ·{" "}
        {runModeLabel(session)}
      </p>
      <h3 className={PANE_SECTION}>Summary</h3>
      <p className={PANE_PROSE}>{session.summary || "Run has not finished yet."}</p>
      <p className="mt-2.5 flex items-center gap-1.5 text-[13.5px] font-semibold text-[#2e9e5b]">
        <Check size={14} strokeWidth={2.5} /> Passed ({passed})
      </p>
      <h3 className={PANE_SECTION}>Run detail</h3>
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
    <div className={PANE_DETAIL}>
      <DetailMeta
        left={<TestCaseStatusPill status={testCase.status} />}
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className={PANE_DETAIL_TITLE}>{testCase.title}</h2>
      <p className={PANE_PROSE}>
        {testCase.note || "No description recorded for this test case."}
      </p>
      <h3 className={PANE_SECTION}>Result</h3>
      {first ? (
        <div className="grid grid-cols-2 gap-4 max-[760px]:grid-cols-1">
          <div>
            <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
              Expected
            </span>
            <p className={RESULT_P}>{first.expected || "—"}</p>
          </div>
          <div>
            <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
              Actual
            </span>
            <p className={RESULT_P}>{first.actual || "—"}</p>
          </div>
        </div>
      ) : (
        <p className={PANE_PROSE}>
          {testCase.status === "pass"
            ? "Passed — no linked finding, so no expected/actual pair was recorded."
            : "No linked finding yet, so no expected/actual pair was recorded."}
        </p>
      )}
      <h3 className={PANE_SECTION}>Steps</h3>
      <ol className="m-0 pl-[22px] text-sm leading-[1.9] text-text-2">
        {steps.map((s) => (
          <li key={s.id}>{s.action ?? s.label}</li>
        ))}
      </ol>
      <h3 className={PANE_SECTION}>Evidence</h3>
      <EvidencePanel session={session} steps={steps} />
      <h3 className={PANE_SECTION}>Findings</h3>
      <div className={SEARCH_BOX}>
        <Search size={15} strokeWidth={1.5} />
        <input
          className={SEARCH_INPUT}
          placeholder="Search linked findings…"
          value={query}
          aria-label="Search linked findings"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {linked.length === 0 ? (
        <p className={`${META} px-0.5 py-2.5`}>No findings linked to this test case.</p>
      ) : (
        linked.map((f) => (
          <button
            type="button"
            key={f.id}
            className={FINDING_ROW}
            onClick={() => onOpenFinding(f.id)}
          >
            <SeverityPill severity={f.severity} />
            <span className={FINDING_ROW_TITLE}>{f.title}</span>
            <span className={META}>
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
    <div className={PANE_DETAIL}>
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
            <span className={META}>Finding</span>
            <span className={META}>Severity: {finding.severity}</span>
          </>
        }
        index={index}
        total={total}
        onPrev={onPrev}
        onNext={onNext}
      />
      <h2 className={PANE_DETAIL_TITLE}>{finding.title}</h2>
      <p className={PANE_PROSE}>{finding.description}</p>
      <h3 className={PANE_SECTION}>Triage</h3>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={BTN_OUTLINE_SM}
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
        <label className="inline-flex items-center gap-[7px] text-[13px] font-medium text-text-2">
          Status
          <select
            className="h-[29px] rounded-[6px] border border-border bg-surface px-2 text-[13px] text-text [font-family:inherit] [font-weight:inherit]"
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
            className={BTN_OUTLINE_SM}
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
      <h3 className={PANE_SECTION}>Expected / actual</h3>
      <div className="grid grid-cols-2 gap-4 max-[760px]:grid-cols-1">
        <div>
          <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
            Expected
          </span>
          <p className={RESULT_P}>{finding.expected || "—"}</p>
        </div>
        <div>
          <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
            Actual
          </span>
          <p className={RESULT_P}>{finding.actual || "—"}</p>
        </div>
      </div>
      <h3 className={PANE_SECTION}>Steps to reproduce</h3>
      {reproLines.length > 0 ? (
        <ol className="m-0 pl-[22px] text-sm leading-[1.9] text-text-2">
          {reproLines.map((line, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: repro lines have no stable id
            <li key={i}>{line}</li>
          ))}
        </ol>
      ) : (
        <p className={PANE_PROSE}>No reproduction steps recorded.</p>
      )}
      {finding.evidence && (
        <p className={PANE_PROSE}>
          <span className="inline-block min-w-[52px] text-xs font-semibold text-text-3">
            Evidence
          </span>{" "}
          {finding.evidence}
        </p>
      )}
      <h3 className={PANE_SECTION}>Evidence replay</h3>
      <EvidencePanel session={session} steps={steps} />
    </div>
  );
}

export function DetailTabChip({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <span className="ml-1.5 inline-flex h-7 items-center gap-1 self-center whitespace-nowrap rounded-[6px] bg-hover px-[11px] text-[13.5px] font-medium text-text hover:bg-hover">
      {label}
      <button
        type="button"
        className="grid size-[18px] place-items-center rounded-[4px] text-text-2 hover:bg-paper hover:text-text"
        aria-label={`Close ${label} tab`}
        onClick={onClose}
      >
        <X size={13} strokeWidth={1.5} />
      </button>
    </span>
  );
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
