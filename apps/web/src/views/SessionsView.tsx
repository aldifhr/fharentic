import type { Session } from "@fharentic/shared/types";
import { FlaskConical, Plus, Search } from "lucide-react";
import { useState } from "react";
import { EmptyState, type Go, SessionCard, SkeletonCards, TabList } from "../components/shared";

export function SessionsView({ go, sessions }: { go: Go; sessions: Session[] | null }) {
  const [tab, setTab] = useState<string>("all");
  const [query, setQuery] = useState("");
  const tabs = ["all", "running", "completed", "failed"] as const;
  const filtered = (sessions ?? []).filter(
    (s) =>
      (tab === "all" || s.status === tab) &&
      s.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="page sessions-page">
      <h1>Sessions</h1>
      <div className="filter-row">
        <div className="search-input">
          <Search size={15} strokeWidth={1.5} />
          <input
            placeholder="Search sessions…"
            value={query}
            aria-label="Search sessions"
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <TabList
          label="Status filter"
          value={tab}
          onChange={setTab}
          tabs={tabs.map((t) => ({
            id: t,
            label: t[0].toUpperCase() + t.slice(1),
            count:
              t === "all"
                ? (sessions?.length ?? 0)
                : (sessions ?? []).filter((s) => s.status === t).length,
          }))}
        />
        <span className="spacer" />
        <button type="button" className="btn-dashed" onClick={() => go("new")}>
          <Plus size={15} strokeWidth={1.5} /> New session
        </button>
      </div>
      {sessions === null ? (
        <div className="session-list">
          <SkeletonCards />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="No sessions here"
          desc="Sessions with this status will appear here."
          action={
            <button type="button" className="btn-primary" onClick={() => go("new")}>
              New session
            </button>
          }
        />
      ) : (
        <div className="session-list">
          {filtered.map((s) => (
            <SessionCard key={s.id} s={s} go={go} />
          ))}
        </div>
      )}
    </div>
  );
}
