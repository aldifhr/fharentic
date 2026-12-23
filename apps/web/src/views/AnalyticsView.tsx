import { Activity } from "lucide-react";
import { api } from "../api";
import { EmptyState, SkeletonCards } from "../components/shared";
import { useRemote } from "../hooks";
import { duration } from "../lib";

/** Local run analytics: counts by outcome and durations, nothing hosted. */
export function AnalyticsView() {
  const { data, failed } = useRemote("Could not load analytics", (signal) => api.analytics(signal));

  return (
    <div className="page">
      <h1>Analytics</h1>
      <p className="lede">
        Local test-run history at a glance — counts and durations from this machine only.
      </p>
      {data === null && !failed ? (
        <SkeletonCards n={2} />
      ) : data === null ? (
        <EmptyState
          icon={Activity}
          title="Analytics not available yet"
          desc="GET /api/analytics did not answer. Once test runs are recorded locally, pass/fail/blocked counts and durations will appear here."
        />
      ) : (
        <>
          <div className="stat-cards">
            <div className="card stat-card">
              <strong>{data.totalRuns}</strong>
              <span>test runs</span>
            </div>
            <div className="card stat-card">
              <strong>{data.passed}</strong>
              <span>passed</span>
            </div>
            <div className="card stat-card">
              <strong>{data.failed}</strong>
              <span>failed</span>
            </div>
            <div className="card stat-card">
              <strong>{data.blocked}</strong>
              <span>blocked</span>
            </div>
          </div>
          <div className="card list-card">
            <div className="list-row">
              <div className="list-main">
                <strong>Average run duration</strong>
                <span>
                  {data.avgDurationSec !== undefined
                    ? duration(Math.round(data.avgDurationSec))
                    : "Not recorded yet"}
                </span>
              </div>
            </div>
            <div className="list-row">
              <div className="list-main">
                <strong>Total run time</strong>
                <span>
                  {data.totalDurationSec !== undefined
                    ? duration(Math.round(data.totalDurationSec))
                    : "Not recorded yet"}
                </span>
              </div>
            </div>
            <div className="list-row">
              <div className="list-main">
                <strong>Skipped</strong>
                <span>{data.skipped} skipped results</span>
              </div>
            </div>
            <div className="list-row">
              <div className="list-main">
                <strong>Flaky tests</strong>
                <span className={data.flakyTests.length > 0 ? "mono" : undefined}>
                  {data.flakyTests.length > 0 ? data.flakyTests.join(", ") : "None recorded yet"}
                </span>
              </div>
            </div>
            {data.findings && (
              <div className="list-row">
                <div className="list-main">
                  <strong>Findings</strong>
                  <span>
                    {data.findings.total} total · {data.findings.open} open ·{" "}
                    {data.findings.quarantined} quarantined · {data.findings.resolved} resolved
                  </span>
                </div>
              </div>
            )}
            {data.sessions && (
              <div className="list-row">
                <div className="list-main">
                  <strong>Sessions</strong>
                  <span>
                    {data.sessions.total} total · {data.sessions.completed} completed ·{" "}
                    {data.sessions.failed} failed · {data.sessions.running} running
                  </span>
                </div>
              </div>
            )}
            <div className="list-row">
              <div className="list-main">
                <strong>Pass rate</strong>
                <span>
                  {data.passRate !== undefined
                    ? `${Math.round(data.passRate * 100)}% of recorded results`
                    : data.passed + data.failed + data.blocked > 0
                      ? `${Math.round((data.passed / (data.passed + data.failed + data.blocked)) * 100)}% of recorded results`
                      : "No results recorded yet"}
                </span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
