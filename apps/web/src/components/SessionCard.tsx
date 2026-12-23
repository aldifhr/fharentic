import type { Session } from "@fharentic/shared/types";
import { Globe } from "lucide-react";
import { duration, timeAgo } from "../lib";
import type { Go } from "./nav";
import { StatusIcon } from "./status";

export function SessionCard({ s, go }: { s: Session; go: Go }) {
  const done = s.steps.filter((x) => x.status === "done").length;
  return (
    <button
      type="button"
      className="flex min-h-11 w-full items-center gap-3 border-b border-border bg-transparent px-2.5 py-2 text-left hover:bg-paper"
      onClick={() => go("session", s.id)}
    >
      <StatusIcon status={s.status} />
      <span className="flex min-w-0 flex-1 items-baseline gap-2.5">
        <strong className="truncate text-sm font-medium">
          {s.title}
          {s.seed && (
            <span className="ml-2 rounded-[6px] border border-border bg-paper px-1.5 align-[2px] text-[11px] font-semibold text-text-2">
              example
            </span>
          )}
        </strong>
        {s.findings.length > 0 && (
          <span className="flex-none whitespace-nowrap text-[12.5px] text-text-2 max-[760px]:hidden">
            {s.findings.length} finding{s.findings.length > 1 ? "s" : ""}
          </span>
        )}
      </span>
      <span className="inline-flex flex-none items-center gap-[7px] whitespace-nowrap text-[12.5px] text-text-2">
        <Globe size={14} strokeWidth={1.5} aria-hidden /> {s.platform} · {timeAgo(s.createdAt)}
        <span className="max-[760px]:hidden">
          {" "}
          · {duration(s.durationSec)} · {done}/{s.steps.length}
        </span>
        <span
          className="grid h-5 w-5 place-items-center rounded-full bg-text text-[10px] font-bold text-white"
          aria-hidden
        >
          {s.platform[0]}
        </span>
      </span>
    </button>
  );
}
