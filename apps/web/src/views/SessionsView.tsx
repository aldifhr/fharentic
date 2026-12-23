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
    <div className="m-0 max-w-none p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1>Sessions</h1>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="mb-0 flex h-[38px] flex-[0_1_280px] items-center gap-[9px] rounded-md border border-border bg-surface px-3 text-text-2 max-[760px]:basis-full">
          <Search size={15} strokeWidth={1.5} />
          <input
            className="min-w-0 flex-1 border-0 bg-transparent [font:inherit] focus:outline-none"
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
        <span className="flex-1" />
        <button
          type="button"
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-dashed border-border-strong bg-transparent px-3.5 text-[13.5px] font-medium text-text-2 hover:bg-surface hover:text-text"
          onClick={() => go("new")}
        >
          <Plus size={15} strokeWidth={1.5} /> New session
        </button>
      </div>
      {sessions === null ? (
        <div className="border-t border-border">
          <SkeletonCards />
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="No sessions here"
          desc="Sessions with this status will appear here."
          action={
            <button
              type="button"
              className="inline-flex h-9 items-center justify-center gap-[7px] rounded-md bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
              onClick={() => go("new")}
            >
              New session
            </button>
          }
        />
      ) : (
        <div className="border-t border-border">
          {filtered.map((s) => (
            <SessionCard key={s.id} s={s} go={go} />
          ))}
        </div>
      )}
    </div>
  );
}
