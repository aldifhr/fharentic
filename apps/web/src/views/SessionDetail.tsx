import { Loader2 } from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../api";
import type { Go } from "../components/nav";
import type { ToolStep } from "../components/StepRow";
import { useErrors } from "../errors";
import { useSession } from "../hooks";
import { reportStats } from "../lib";
import { SessionHeader } from "./session/SessionHeader";
import { SessionPanel } from "./session/SessionPanel";
import { SessionTimeline } from "./session/SessionTimeline";
import {
  clampPaneWidth,
  PANE_DEFAULT_WIDTH,
  PANE_MIN_WIDTH,
  usePaneWidth,
} from "./session/usePaneWidth";

export function SessionDetail({
  id,
  go,
  refresh,
  onMenu,
}: {
  id: string;
  go: Go;
  refresh: () => Promise<void>;
  onMenu?: () => void;
}) {
  const { run } = useErrors();
  const { session, load } = useSession(id);
  const [followUp, setFollowUp] = useState("");
  const [paneExpanded, setPaneExpanded] = useState(false);
  const [paneOpen, setPaneOpen] = useState(true);
  const transcriptRef = useRef<HTMLElement | null>(null);
  const { paneWidth, setPaneWidth, startPaneResize, resizePaneByKey } = usePaneWidth();

  if (!session)
    return (
      <div className="mx-auto max-w-[964px] p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
        <div className="grid place-items-center p-[90px] text-text-2">
          <Loader2 className="animate-spin" />
        </div>
      </div>
    );
  const done = session.steps.filter((s) => s.status === "done").length;
  const passed = session.testCases.filter((t) => t.status === "pass").length;
  const stats = reportStats(session);
  const steps = session.steps as ToolStep[];

  const sendFollowUp = async () => {
    if (!followUp.trim()) return;
    const result = await run("Could not send the follow-up", () =>
      api.message(id, followUp.trim()),
    );
    if (!result.ok) return;
    setFollowUp("");
    await load();
    void refresh();
  };

  const deleteSession = async () => {
    if (!window.confirm(`Delete "${session.title}"? This cannot be undone.`)) return;
    const result = await run("Could not delete the session", () => api.deleteSession(id));
    if (!result.ok) return;
    await refresh();
    go("sessions");
  };

  const paneGridClass =
    paneOpen && !paneExpanded ? "grid-cols-[minmax(0,1fr)_var(--pane-width,620px)]" : "grid-cols-1";

  return (
    <div className="flex h-screen flex-col max-[1100px]:h-auto">
      <SessionHeader
        session={session}
        paneOpen={paneOpen}
        onTogglePane={() => setPaneOpen(!paneOpen)}
        onMenu={onMenu}
        onExportReport={() => go("report", id)}
        onDelete={() => void deleteSession()}
      />

      <div
        className={`relative grid min-h-0 flex-1 ${paneGridClass} max-[1100px]:grid-cols-1`}
        style={{ "--pane-width": `${Math.round(paneWidth)}px` } as React.CSSProperties}
      >
        <SessionTimeline
          session={session}
          id={id}
          steps={steps}
          done={done}
          go={go}
          followUp={followUp}
          setFollowUp={setFollowUp}
          onSendFollowUp={() => void sendFollowUp()}
          onRerunDone={load}
          transcriptRef={transcriptRef}
          paneOpen={paneOpen}
          paneExpanded={paneExpanded}
        />

        {paneOpen && !paneExpanded && (
          <hr
            className="absolute inset-y-0 right-[calc(var(--pane-width,620px)_-_4px)] z-[5] m-0 h-auto w-2 cursor-col-resize touch-none border-0 bg-transparent p-0 outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:rounded-[2px] after:bg-transparent after:transition-[background] after:duration-[120ms] hover:after:bg-lime-hover focus-visible:after:bg-lime-hover max-[1100px]:hidden"
            aria-orientation="vertical"
            aria-label="Resize panel"
            aria-valuenow={Math.round(paneWidth)}
            aria-valuemin={PANE_MIN_WIDTH}
            aria-valuemax={clampPaneWidth(window.innerWidth)}
            tabIndex={0}
            title="Drag to resize. Double-click to reset."
            onPointerDown={startPaneResize}
            onKeyDown={resizePaneByKey}
            onDoubleClick={() => setPaneWidth(clampPaneWidth(PANE_DEFAULT_WIDTH))}
          />
        )}

        {paneOpen && (
          <SessionPanel
            session={session}
            steps={steps}
            id={id}
            passed={passed}
            done={done}
            findingsCount={stats.findings}
            paneExpanded={paneExpanded}
            setPaneExpanded={setPaneExpanded}
            load={load}
            refresh={refresh}
          />
        )}
      </div>
    </div>
  );
}
