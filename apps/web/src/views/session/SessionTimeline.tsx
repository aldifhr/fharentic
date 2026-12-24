import type { Session } from "@fharentic/shared/types";
import { ArrowDown, ArrowRight, Download } from "lucide-react";
import { api } from "../../api";
import { Composer } from "../../components/Composer";
import type { Go } from "../../components/nav";
import { StepRow, type ToolStep } from "../../components/StepRow";
import { CredentialRerun } from "./CredentialRerun";
import { BTN_OUTLINE_SM } from "./styles";

export function SessionTimeline({
  session,
  id,
  steps,
  done,
  go,
  followUp,
  setFollowUp,
  onSendFollowUp,
  onRerunDone,
  transcriptRef,
  paneOpen,
  paneExpanded,
}: {
  session: Session;
  id: string;
  steps: ToolStep[];
  done: number;
  go: Go;
  followUp: string;
  setFollowUp: (value: string) => void;
  onSendFollowUp: () => void;
  onRerunDone: () => Promise<void> | void;
  transcriptRef: React.RefObject<HTMLElement | null>;
  paneOpen: boolean;
  paneExpanded: boolean;
}) {
  return (
    <section
      className={`flex min-w-0 flex-col overflow-y-auto px-[55px] pt-6 pb-5 max-[1100px]:overflow-y-visible max-[1100px]:px-8 max-[760px]:px-4 max-[760px]:pt-5 max-[760px]:pb-4 ${paneOpen ? "" : "mx-auto w-[min(500px,100%)]"} ${paneExpanded && paneOpen ? "hidden" : ""}`}
      aria-label="Session timeline"
      ref={transcriptRef}
    >
      <p className="mb-4 text-xs text-text-3">
        {session.runMode === "real"
          ? "Real browser run — recording, console, and network evidence in the panel."
          : "Simulated run — no browser was launched. Steps below are the planned tooling actions."}
      </p>
      <div className="mb-[18px] max-w-[88%] self-end whitespace-pre-wrap rounded-xl bg-[#f0f0ea] px-3.5 py-2.5 text-sm leading-normal [overflow-wrap:anywhere]">
        {session.prompt || session.charter}
      </div>

      <section
        className="mt-1 mb-2 flex flex-col"
        aria-label={`Steps ${done} of ${steps.length} done`}
      >
        {steps.map((s) => (
          <StepRow
            key={s.id}
            step={s}
            screenshotUrl={
              s.tool === "screenshot" && /screenshot captured/i.test(s.result ?? "")
                ? api.sessionScreenshotUrl(id)
                : api.sessionScreenshotUrl(id, s.id)
            }
          />
        ))}
      </section>

      {session.messages
        .filter(
          (m) =>
            !(m.role === "agent" && m.text === session.summary) &&
            !(m.role === "user" && m.text === session.prompt),
        )
        .map((m) =>
          m.role === "user" ? (
            <div
              className="mb-[18px] max-w-[88%] self-end whitespace-pre-wrap rounded-xl bg-[#f0f0ea] px-3.5 py-2.5 text-sm leading-normal [overflow-wrap:anywhere]"
              key={m.id}
            >
              {m.text}
            </div>
          ) : (
            <p
              className="my-3.5 whitespace-pre-wrap text-[14.5px] leading-[1.6] [overflow-wrap:anywhere]"
              key={m.id}
            >
              {m.text}
            </p>
          ),
        )}

      {session.status === "completed" ? (
        <div className="mt-4 mb-2 rounded-card border border-border bg-surface px-4 py-3.5">
          <h3>Completed report</h3>
          <p className="mb-3 line-clamp-2 text-[13.5px] text-text-2">{session.summary}</p>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={BTN_OUTLINE_SM} onClick={() => go("report", id)}>
              Open report <ArrowRight size={13} />
            </button>
            <a className={BTN_OUTLINE_SM} href={api.reportUrl(id)}>
              <Download size={13} /> Export
            </a>
          </div>
        </div>
      ) : (
        <p className="my-3.5 whitespace-pre-wrap text-[14.5px] leading-[1.6] text-text-2 [overflow-wrap:anywhere]">
          {session.status === "running"
            ? `Running — ${done}/${steps.length} steps done.`
            : "Run failed. Send a follow-up to run the remaining steps again."}
        </p>
      )}

      <div className="sticky bottom-0 mt-auto bg-panel pt-[18px]">
        <div className="mb-2 flex justify-end">
          <button
            type="button"
            className="inline-flex h-7 items-center gap-[5px] rounded-full border border-border bg-surface px-[11px] text-[12.5px] font-medium text-text-2 shadow-[0_2px_8px_rgba(28,28,26,0.08)]"
            onClick={() =>
              transcriptRef.current?.scrollTo({
                top: transcriptRef.current.scrollHeight,
                behavior: "smooth",
              })
            }
          >
            <ArrowDown size={13} strokeWidth={1.5} /> Scroll to end
          </button>
        </div>
        {session.targetUrl && <CredentialRerun id={id} onDone={onRerunDone} />}
        <Composer
          variant="followup"
          value={followUp}
          setValue={setFollowUp}
          onSend={onSendFollowUp}
          placeholder="Follow up: re-check an area, dig into a finding…"
        />
      </div>
    </section>
  );
}
