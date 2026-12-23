import { Bug, Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { Composer, EmptyState, FindingCard, type Go, SeverityPill } from "../components/shared";
import { useErrors } from "../errors";
import { useSession } from "../hooks";
import { duration, reportStats, timeAgo } from "../lib";

const PILL =
  "inline-flex items-center rounded-md px-[7px] py-px text-[11.5px] leading-normal font-semibold align-[1px] whitespace-nowrap";
const TC_PILL: Record<string, string> = {
  pass: "bg-lime-tint text-green",
  fail: "bg-red-tint text-[#b3261e]",
  blocked: "bg-amber-tint text-amber",
  untested: "bg-paper text-text-2",
};

export function ReportView({ id, go }: { id: string; go: Go }) {
  const { run } = useErrors();
  const { session, load } = useSession(id);
  const [followUp, setFollowUp] = useState("");
  if (!session)
    return (
      <div className="px-8 py-8 max-w-[964px] mx-auto max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
        <div className="grid place-items-center p-[90px] text-text-2">
          <Loader2 className="animate-spin" />
        </div>
      </div>
    );
  const stats = reportStats(session);
  return (
    <div className="px-8 py-8 max-w-[964px] mx-auto max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <div className="flex items-center justify-between gap-4 [&>h1]:mb-2">
        <h1>{session.title}</h1>
        <a
          className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-sm font-semibold rounded-md justify-center no-underline hover:bg-lime-hover"
          href={api.reportUrl(id)}
        >
          <Download size={15} /> Export Markdown
        </a>
      </div>
      <p className="text-text-2 text-[12.5px] leading-[1.45]">
        {session.platform} · {session.providerName} ·{" "}
        {session.runMode === "real" ? "real browser run" : "simulated run"} ·{" "}
        {timeAgo(session.createdAt)}
      </p>
      <div className="grid grid-cols-4 gap-3 mt-[18px] mb-1 max-[760px]:grid-cols-2">
        <div className="bg-surface border border-border rounded-card px-[18px] py-4 flex flex-col [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em] [&_span]:text-text-2 [&_span]:text-[12.5px]">
          <strong>{stats.findings}</strong>
          <span>findings</span>
        </div>
        <div className="bg-surface border border-border rounded-card px-[18px] py-4 flex flex-col [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em] [&_span]:text-text-2 [&_span]:text-[12.5px]">
          <strong>{stats.criticalHigh}</strong>
          <span>critical + high</span>
        </div>
        <div className="bg-surface border border-border rounded-card px-[18px] py-4 flex flex-col [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em] [&_span]:text-text-2 [&_span]:text-[12.5px]">
          <strong>
            {stats.testsPassed}/{stats.testsTotal}
          </strong>
          <span>tests passed</span>
        </div>
        <div className="bg-surface border border-border rounded-card px-[18px] py-4 flex flex-col [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em] [&_span]:text-text-2 [&_span]:text-[12.5px]">
          <strong>{duration(session.durationSec)}</strong>
          <span>duration</span>
        </div>
      </div>
      <h2>Summary</h2>
      <p className="max-w-[720px] leading-[1.6]">
        {session.summary || "Run has not finished yet."}
      </p>
      <h2>Test cases</h2>
      <div className="bg-surface border border-border rounded-card px-4 py-0.5">
        {session.testCases.map((tc) => (
          <div
            className="flex items-center gap-3 min-h-11 py-2 border-b border-border flex-wrap last:border-b-0"
            key={tc.id}
          >
            <span className="flex-1 min-w-[180px] text-[13.5px]">{tc.title}</span>
            <span className={`${PILL} ${TC_PILL[tc.status] ?? TC_PILL.untested}`}>{tc.status}</span>
          </div>
        ))}
      </div>
      <h2>Findings</h2>
      {session.findings.length === 0 ? (
        <EmptyState icon={Bug} title="No findings" desc="Nothing recorded for this session yet." />
      ) : (
        <div className="bg-surface border border-border rounded-card px-4 py-1 overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Severity</th>
                <th>Finding</th>
                <th>Area</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {session.findings.map((f) => (
                <tr key={f.id}>
                  <td>
                    <SeverityPill severity={f.severity} />
                  </td>
                  <td>{f.title}</td>
                  <td>{f.area}</td>
                  <td>{f.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {session.findings.map((f) => (
        <FindingCard key={f.id} f={f} sessionId={id} reload={load} />
      ))}
      <h2>Follow up</h2>
      <Composer
        value={followUp}
        setValue={setFollowUp}
        placeholder="Ask for a re-check…"
        onSend={async () => {
          if (!followUp.trim()) return;
          const result = await run("Could not send the follow-up", () =>
            api.message(id, followUp.trim()),
          );
          if (!result.ok) return;
          setFollowUp("");
          go("session", id);
        }}
      />
    </div>
  );
}
