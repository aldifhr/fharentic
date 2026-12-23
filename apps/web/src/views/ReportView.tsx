import { Bug, Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { Composer, EmptyState, FindingCard, type Go, SeverityPill } from "../components/shared";
import { useErrors } from "../errors";
import { useSession } from "../hooks";
import { duration, reportStats, timeAgo } from "../lib";

export function ReportView({ id, go }: { id: string; go: Go }) {
  const { run } = useErrors();
  const { session, load } = useSession(id);
  const [followUp, setFollowUp] = useState("");
  if (!session)
    return (
      <div className="page">
        <div className="center-spinner">
          <Loader2 className="spin" />
        </div>
      </div>
    );
  const stats = reportStats(session);
  return (
    <div className="page">
      <div className="page-head">
        <h1>{session.title}</h1>
        <a className="btn-primary" href={api.reportUrl(id)}>
          <Download size={15} /> Export Markdown
        </a>
      </div>
      <p className="meta">
        {session.platform} · {session.providerName} · simulated run (v1) ·{" "}
        {timeAgo(session.createdAt)}
      </p>
      <div className="stat-cards">
        <div className="card stat-card">
          <strong>{stats.findings}</strong>
          <span>findings</span>
        </div>
        <div className="card stat-card">
          <strong>{stats.criticalHigh}</strong>
          <span>critical + high</span>
        </div>
        <div className="card stat-card">
          <strong>
            {stats.testsPassed}/{stats.testsTotal}
          </strong>
          <span>tests passed</span>
        </div>
        <div className="card stat-card">
          <strong>{duration(session.durationSec)}</strong>
          <span>duration</span>
        </div>
      </div>
      <h2>Summary</h2>
      <p className="prose">{session.summary || "Run has not finished yet."}</p>
      <h2>Test cases</h2>
      <div className="card tc-card">
        {session.testCases.map((tc) => (
          <div className="tc-row" key={tc.id}>
            <span className="tc-title">{tc.title}</span>
            <span className={`pill pill-tc-${tc.status}`}>{tc.status}</span>
          </div>
        ))}
      </div>
      <h2>Findings</h2>
      {session.findings.length === 0 ? (
        <EmptyState icon={Bug} title="No findings" desc="Nothing recorded for this session yet." />
      ) : (
        <div className="card table-card">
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
