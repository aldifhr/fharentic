import type { Session, Settings } from "@fharentic/shared/types";
import { ArrowRight, Check, ChevronRight, Circle, FlaskConical } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { EmptyState, type Go, SessionCard, SkeletonCards } from "../components/shared";
import { isAbortError, useErrors } from "../errors";
import { CHECKLIST, toggleChecklist } from "../lib";

export function HomeView({
  go,
  sessions,
  settings,
}: {
  go: Go;
  sessions: Session[] | null;
  settings: Settings | null;
}) {
  const { run, reportError } = useErrors();
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  // Latest checklist, so a failed save only rolls back if nothing newer landed.
  const checklistRef = useRef(checklist);
  checklistRef.current = checklist;

  useEffect(() => {
    const ctrl = new AbortController();
    api
      .checklist(ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setChecklist(data);
      })
      .catch((err) => {
        if (!isAbortError(err)) reportError("Could not load the checklist", err);
      });
    return () => ctrl.abort();
  }, [reportError]);

  const toggle = async (id: string) => {
    const previous = checklist;
    const next = toggleChecklist(checklist, id);
    setChecklist(next);
    const result = await run("Could not save the checklist", () => api.saveChecklist(next));
    if (!result.ok && checklistRef.current === next) setChecklist(previous);
  };

  const recent = (sessions ?? []).slice(0, 3);
  return (
    <div className="mx-auto grid max-w-[1159px] grid-cols-[minmax(0,735px)_320px] gap-10 p-8 max-[1100px]:grid-cols-1 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <div className="min-w-0">
        <h1>Welcome{settings ? `, ${settings.name}` : ""}</h1>
        <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
          Your QA workspace for manual exploration and automation runs. Describe what to test,
          follow the steps, and export the report.
        </p>
        <div className="mb-1 rounded-card border border-border bg-surface px-4 py-0.5">
          {CHECKLIST.map((item) => (
            <div
              className="flex items-center gap-3 border-b border-border py-[9px] last:border-b-0"
              key={item.id}
            >
              <button
                type="button"
                className="grid place-items-center p-0.5 text-text-3"
                aria-label={`Mark ${item.title}`}
                aria-pressed={Boolean(checklist[item.id])}
                onClick={() => void toggle(item.id)}
              >
                {checklist[item.id] ? (
                  <span className="grid size-[18px] flex-none place-items-center rounded-full bg-lime text-black">
                    <Check size={13} strokeWidth={2.5} />
                  </span>
                ) : (
                  <Circle size={18} strokeWidth={1.5} />
                )}
              </button>
              <div className="flex min-w-0 flex-1 flex-col">
                <strong
                  className={`text-sm font-medium leading-[1.35] ${checklist[item.id] ? "text-text-2 line-through" : ""}`}
                >
                  {item.title}
                </strong>
                <span className="text-[12.5px] leading-[1.4] text-text-2">{item.desc}</span>
              </div>
              <ChevronRight size={16} strokeWidth={1.5} className="text-text-2" />
            </div>
          ))}
        </div>
        <h2>Recent sessions</h2>
        {sessions === null ? (
          <SkeletonCards n={2} />
        ) : recent.length === 0 ? (
          <EmptyState
            icon={FlaskConical}
            title="No sessions yet"
            desc="Start your first exploratory session."
            action={
              <button
                type="button"
                className="inline-flex h-9 items-center justify-center gap-[7px] rounded-[6px] bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
                onClick={() => go("new")}
              >
                New session <ArrowRight size={15} />
              </button>
            }
          />
        ) : (
          <div className="border-t border-border">
            {recent.map((s) => (
              <SessionCard key={s.id} s={s} go={go} />
            ))}
          </div>
        )}
      </div>
      <aside className="flex min-w-0 flex-col gap-3.5 pt-[52px] max-[1100px]:pt-0">
        <div className="mb-0 rounded-card border border-border bg-surface p-[16px_18px]">
          <h3>How runs work</h3>
          <ul className="m-0 pl-4 text-[13px] leading-[1.5] text-text-2">
            <li className="mb-1 last:mb-0">
              Runs execute in a <strong>real local browser</strong> when the brief includes an
              http(s) URL; without one they are simulated and clearly labelled.
            </li>
            <li className="mb-1 last:mb-0">
              Manual QA is real: charter, test cases, findings, notes, Markdown export.
            </li>
            <li className="mb-1 last:mb-0">
              Automation-ready: YAML test suites and a Playwright script field per session.
            </li>
          </ul>
        </div>
        <div className="mb-0 rounded-card border border-border bg-surface p-[16px_18px]">
          <h3>Shortcuts</h3>
          <p className="mb-1.5 text-[13px] last:mb-0">
            <kbd>Ctrl K</kbd> command palette
          </p>
          <p className="mb-1.5 text-[13px] last:mb-0">
            <kbd>Esc</kbd> close dialogs
          </p>
        </div>
      </aside>
    </div>
  );
}
