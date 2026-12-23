import { FastForward, Maximize, Pause, Play, Rewind } from "lucide-react";
import { useRef, useState } from "react";
import type { ToolStep } from "../../components/StepRow";
import { ActivityLog } from "./ActivityLog";
import { ICON_BTN, META, MONO } from "./styles";
import { type RunSession, runModeLabel } from "./types";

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
              <i
                className="mr-[5px] inline-block size-[9px] rounded-[2px]"
                style={{ background: color }}
              />{" "}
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
