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
      <div className="page">
        <h1>Runs</h1>
        <SkeletonCards />
      </div>
    );
  return (
    <div className="page">
      <div className="page-head">
        <h1>Runs</h1>
        <button type="button" className="btn-ghost" onClick={() => go("run-groups")}>
          Run groups
        </button>
      </div>
      {sessions.length === 0 ? (
        <EmptyState
          icon={Play}
          title="No runs yet"
          desc="Each session you start becomes a run here."
          action={
            <button type="button" className="btn-primary" onClick={() => go("new")}>
              New session
            </button>
          }
        />
      ) : (
        <div className="card table-card">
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
                <tr key={s.id} className="clickable" onClick={() => go("session", s.id)}>
                  <td>
                    <button
                      type="button"
                      className="run-link"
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
                  <td className="num">{s.findings.length}</td>
                  <td className="num">{timeAgo(s.createdAt)}</td>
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
    <div className="page">
      <h1>Quarantine</h1>
      <p className="lede">Flaky or known-broken checks, parked so they stop blocking the signal.</p>
      <TabList
        label="Finding status"
        className="underline-tabs"
        tabClassName="utab"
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
        <div className="card table-card">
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
                  <td className="num">
                    <button
                      type="button"
                      className="btn-ghost"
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
