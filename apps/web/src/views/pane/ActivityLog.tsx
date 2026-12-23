import { ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import type { ToolStep } from "../../components/StepRow";
import { clock } from "../../lib";
import { ICON_BTN, LOG_TABLE, META, MONO, PANE_TAB } from "./styles";
import type { RunSession } from "./types";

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

export function ActivityLog({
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
