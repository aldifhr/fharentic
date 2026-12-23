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
    <div className="page home-grid">
      <div>
        <h1>Welcome{settings ? `, ${settings.name}` : ""}</h1>
        <p className="lede">
          Your QA workspace for manual exploration and automation runs. Describe what to test,
          follow the steps, and export the report.
        </p>
        <div className="card checklist">
          {CHECKLIST.map((item) => (
            <div className="check-row" key={item.id}>
              <button
                type="button"
                className="check-btn"
                aria-label={`Mark ${item.title}`}
                aria-pressed={Boolean(checklist[item.id])}
                onClick={() => void toggle(item.id)}
              >
                {checklist[item.id] ? (
                  <span className="check-done">
                    <Check size={13} strokeWidth={2.5} />
                  </span>
                ) : (
                  <Circle size={18} strokeWidth={1.5} />
                )}
              </button>
              <div className="check-text">
                <strong className={checklist[item.id] ? "struck" : ""}>{item.title}</strong>
                <span>{item.desc}</span>
              </div>
              <ChevronRight size={16} strokeWidth={1.5} className="muted" />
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
              <button type="button" className="btn-primary" onClick={() => go("new")}>
                New session <ArrowRight size={15} />
              </button>
            }
          />
        ) : (
          <div className="session-list">
            {recent.map((s) => (
              <SessionCard key={s.id} s={s} go={go} />
            ))}
          </div>
        )}
      </div>
      <aside className="right-rail">
        <div className="card rail-card">
          <h3>How v1 works</h3>
          <ul>
            <li>
              Runs are <strong>simulated locally</strong> — no AI provider or real browser yet.
            </li>
            <li>Manual QA is real: charter, test cases, findings, notes, Markdown export.</li>
            <li>
              Automation-ready: each session carries a Playwright script field for the future
              runner.
            </li>
          </ul>
        </div>
        <div className="card rail-card">
          <h3>Shortcuts</h3>
          <p>
            <kbd>Ctrl K</kbd> command palette
          </p>
          <p>
            <kbd>Esc</kbd> close dialogs
          </p>
        </div>
      </aside>
    </div>
  );
}
