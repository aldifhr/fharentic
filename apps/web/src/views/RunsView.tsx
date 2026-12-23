import type { Session } from "@fharentic/shared/types";
import { Play, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import {
  EmptyState,
  type Go,
  SeverityPill,
  SkeletonCards,
  StatusPill,
  TabList,
} from "../components/shared";
import { useErrors } from "../errors";
import { timeAgo } from "../lib";

export function RunsView({ go, sessions }: { go: Go; sessions: Session[] | null }) {
  if (sessions === null)
    return (
      <div className="px-8 py-8 max-w-[964px] mx-auto max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
        <h1>Runs</h1>
        <SkeletonCards />
      </div>
    );
  return (
    <div className="px-8 py-8 max-w-[964px] mx-auto max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <div className="flex items-center justify-between gap-4 [&>h1]:mb-2">
        <h1>Runs</h1>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 h-9 px-3.5 text-[13.5px] border border-border rounded-md bg-surface font-medium no-underline text-text justify-center hover:bg-paper"
          onClick={() => go("run-groups")}
        >
          Run groups
        </button>
      </div>
      {sessions.length === 0 ? (
        <EmptyState
          icon={Play}
          title="No runs yet"
          desc="Each session you start becomes a run here."
          action={
            <button
              type="button"
              className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-sm font-semibold rounded-md justify-center no-underline hover:bg-lime-hover"
              onClick={() => go("new")}
            >
              New session
            </button>
          }
        />
      ) : (
        <div className="bg-surface border border-border rounded-card px-4 py-1 overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Run</th>
                <th>Provider</th>
                <th>Status</th>
                <th>Findings</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                // Mouse convenience only; the keyboard path is the real
                // <button> in the title cell.
                <tr
                  key={s.id}
                  className="cursor-pointer [&:hover>td]:bg-paper"
                  onClick={() => go("session", s.id)}
                >
                  <td>
                    <button
                      type="button"
                      className="text-left p-0 hover:underline"
                      aria-label={`Open run ${s.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        go("session", s.id);
                      }}
                    >
                      {s.title}
                    </button>
                  </td>
                  <td>{s.providerName}</td>
                  <td>
                    <StatusPill status={s.status} />
                  </td>
                  <td className="text-right">{s.findings.length}</td>
                  <td className="text-right">{timeAgo(s.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function QuarantineView({
  sessions,
  refresh,
}: {
  sessions: Session[] | null;
  refresh: () => Promise<void>;
}) {
  const { run } = useErrors();
  const [tab, setTab] = useState("quarantined");
  const all = (sessions ?? []).flatMap((s) =>
    s.findings.map((f) => ({ ...f, sessionTitle: s.title })),
  );
  const items = all.filter((f) => f.status === tab);
  return (
    <div className="px-8 py-8 max-w-[964px] mx-auto max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1>Quarantine</h1>
      <p className="text-text-2 max-w-[600px] mb-5 leading-[1.55]">
        Flaky or known-broken checks, parked so they stop blocking the signal.
      </p>
      <TabList
        label="Finding status"
        variant="underline"
        value={tab}
        onChange={setTab}
        tabs={["quarantined", "open", "resolved"].map((t) => ({
          id: t,
          label: t[0].toUpperCase() + t.slice(1),
          count: all.filter((f) => f.status === t).length,
        }))}
      />
      {items.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title={`Nothing ${tab}`}
          desc="Findings you quarantine from a session report will land here."
        />
      ) : (
        <div className="bg-surface border border-border rounded-card px-4 py-1 overflow-x-auto">
          <table>
            <thead>
              <tr>
                <th>Severity</th>
                <th>Finding</th>
                <th>Session</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((f) => (
                <tr key={f.id}>
                  <td>
                    <SeverityPill severity={f.severity} />
                  </td>
                  <td>{f.title}</td>
                  <td>{f.sessionTitle}</td>
                  <td className="text-right">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 h-9 px-3.5 text-[13.5px] border border-border rounded-md bg-surface font-medium no-underline text-text justify-center hover:bg-paper"
                      onClick={async () => {
                        const result = await run("Could not update finding", () =>
                          api.setFindingStatus(
                            f.id,
                            tab === "quarantined" ? "open" : "quarantined",
                          ),
                        );
                        if (result.ok) await refresh();
                      }}
                    >
                      {tab === "quarantined" ? "Release" : "Quarantine"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
