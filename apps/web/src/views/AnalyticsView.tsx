import { Activity } from "lucide-react";
import { api } from "../api";
import { EmptyState, SkeletonCards } from "../components/shared";
import { useRemote } from "../hooks";
import { duration } from "../lib";

/** Local run analytics: counts by outcome and durations, nothing hosted. */
export function AnalyticsView() {
  const { data, failed } = useRemote("Could not load analytics", (signal) => api.analytics(signal));

  return (
    <div className="mx-auto max-w-[964px] p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1>Analytics</h1>
      <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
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
          <div className="mb-1 mt-[18px] grid grid-cols-4 gap-3 max-[760px]:grid-cols-2">
            <div className="flex flex-col rounded-card border border-border bg-surface px-[18px] py-4 [&_span]:text-[12.5px] [&_span]:text-text-2 [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em]">
              <strong>{data.totalRuns}</strong>
              <span>test runs</span>
            </div>
            <div className="flex flex-col rounded-card border border-border bg-surface px-[18px] py-4 [&_span]:text-[12.5px] [&_span]:text-text-2 [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em]">
              <strong>{data.passed}</strong>
              <span>passed</span>
            </div>
            <div className="flex flex-col rounded-card border border-border bg-surface px-[18px] py-4 [&_span]:text-[12.5px] [&_span]:text-text-2 [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em]">
              <strong>{data.failed}</strong>
              <span>failed</span>
            </div>
            <div className="flex flex-col rounded-card border border-border bg-surface px-[18px] py-4 [&_span]:text-[12.5px] [&_span]:text-text-2 [&_strong]:text-[28px] [&_strong]:font-semibold [&_strong]:tracking-[-0.02em]">
              <strong>{data.blocked}</strong>
              <span>blocked</span>
            </div>
          </div>
          <div className="mb-4 rounded-card border border-border bg-surface px-[18px] py-0.5">
            <div className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0">
              <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                <strong>Average run duration</strong>
                <span>
                  {data.avgDurationSec !== undefined
                    ? duration(Math.round(data.avgDurationSec))
                    : "Not recorded yet"}
                </span>
              </div>
            </div>
            <div className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0">
              <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                <strong>Total run time</strong>
                <span>
                  {data.totalDurationSec !== undefined
                    ? duration(Math.round(data.totalDurationSec))
                    : "Not recorded yet"}
                </span>
              </div>
            </div>
            <div className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0">
              <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                <strong>Skipped</strong>
                <span>{data.skipped} skipped results</span>
              </div>
            </div>
            <div className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0">
              <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                <strong>Flaky tests</strong>
                <span className={data.flakyTests.length > 0 ? "font-mono" : undefined}>
                  {data.flakyTests.length > 0 ? data.flakyTests.join(", ") : "None recorded yet"}
                </span>
              </div>
            </div>
            {data.findings && (
              <div className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0">
                <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                  <strong>Findings</strong>
                  <span>
                    {data.findings.total} total · {data.findings.open} open ·{" "}
                    {data.findings.quarantined} quarantined · {data.findings.resolved} resolved
                  </span>
                </div>
              </div>
            )}
            {data.sessions && (
              <div className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0">
                <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                  <strong>Sessions</strong>
                  <span>
                    {data.sessions.total} total · {data.sessions.completed} completed ·{" "}
                    {data.sessions.failed} failed · {data.sessions.running} running
                  </span>
                </div>
              </div>
            )}
            <div className="flex min-h-14 flex-wrap items-center gap-3.5 border-b border-border py-[11px] last:border-b-0">
              <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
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
