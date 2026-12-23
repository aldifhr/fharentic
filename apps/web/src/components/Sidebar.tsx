import type { Session, Settings, WorkspaceList } from "@fharentic/shared/types";
import {
  ArrowLeft,
  CircleHelp,
  ClipboardList,
  FlaskConical,
  Layers,
  Play,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { timeAgo } from "../lib";
import { type Go, NAV, type View } from "./nav";
import { StatusIcon } from "./status";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher";

const NAV_ROW =
  "flex items-center gap-2.5 w-full h-9 px-2.5 rounded-md font-medium text-left hover:bg-hover";
const navRow = (selected = false) => `${NAV_ROW}${selected ? " bg-hover" : ""}`;

const SIDE_SESSION =
  "flex items-center gap-2 w-full min-h-8 px-2.5 py-1 rounded-md text-[13px] text-left text-text-2 hover:bg-hover hover:text-text";
const sideSession = (selected = false) => `${SIDE_SESSION}${selected ? " bg-hover text-text" : ""}`;

export function Sidebar({
  view,
  sessionId,
  sessions,
  settings,
  open,
  onClose,
  onOpenPalette,
  go,
  onWorkspaceChanged,
}: {
  view: View;
  sessionId: string | null;
  sessions: Session[] | null;
  settings: Settings | null;
  open: boolean;
  onClose: () => void;
  onOpenPalette: () => void;
  go: Go;
  onWorkspaceChanged: (list: WorkspaceList) => void;
}) {
  const inSessionWorkspace = ["new", "sessions", "session", "report"].includes(view);
  const sideBottom = (
    <div className="mt-auto pt-4">
      <button type="button" className={navRow()} onClick={() => go("settings")}>
        <SettingsIcon size={16} strokeWidth={1.5} /> Settings
      </button>
      <button type="button" className={navRow()} onClick={() => go("knowledge")}>
        <CircleHelp size={16} strokeWidth={1.5} /> Help &amp; updates
      </button>
    </div>
  );

  return (
    <>
      {open && (
        <button
          type="button"
          className="hidden max-[760px]:block max-[760px]:fixed max-[760px]:inset-0 max-[760px]:bg-[rgba(28,28,26,0.35)] max-[760px]:z-[39]"
          aria-label="Close sidebar"
          onClick={onClose}
        />
      )}
      <aside
        className={`shrink-0 ${
          view === "session"
            ? "w-[185px] basis-[185px] p-[10px_8px]"
            : "w-[255px] basis-[255px] p-3"
        } bg-paper border-r border-border flex flex-col gap-px sticky top-0 h-screen overflow-y-auto max-[760px]:fixed max-[760px]:left-0 max-[760px]:top-0 max-[760px]:z-40 max-[760px]:w-[min(255px,85vw)] max-[760px]:basis-[min(255px,85vw)] max-[760px]:transition-transform max-[760px]:duration-200 max-[760px]:shadow-[0_0_40px_rgba(0,0,0,0.18)] ${
          open ? "max-[760px]:translate-x-0" : "max-[760px]:-translate-x-full"
        }`}
        aria-label="Sidebar"
      >
        {view === "settings" ? (
          <>
            <button type="button" className={navRow()} onClick={() => go("home")}>
              <ArrowLeft size={16} strokeWidth={1.5} /> Back to app
            </button>
            <div className="text-[12px] font-semibold text-text-2 mt-4 mx-2.5 mb-1.5">Account</div>
            <button type="button" className={navRow(true)}>
              <SettingsIcon size={16} strokeWidth={1.5} /> Profile
            </button>
            <button
              type="button"
              className={navRow()}
              onClick={() => {
                onClose();
                document.getElementById("providers")?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              <Sparkles size={16} strokeWidth={1.5} /> LLM providers
            </button>
            <div className="text-[12px] font-semibold text-text-2 mt-4 mx-2.5 mb-1.5">
              Workspace
            </div>
            <button type="button" className={navRow()} onClick={() => go("rules")}>
              <ClipboardList size={16} strokeWidth={1.5} /> Testing rules
            </button>
          </>
        ) : inSessionWorkspace ? (
          <>
            {view === "session" && (
              <>
                <WorkspaceSwitcher settings={settings} onChanged={onWorkspaceChanged} />
                <button
                  type="button"
                  className="flex items-center gap-2 w-full h-9 mt-2 mb-3 px-2.5 border border-border rounded-md bg-surface text-text-2 text-[13.5px] text-left"
                  onClick={onOpenPalette}
                >
                  <Search size={15} strokeWidth={1.5} /> Search
                  <kbd>Ctrl K</kbd>
                </button>
              </>
            )}
            <button type="button" className={navRow()} onClick={() => go("home")}>
              <ArrowLeft size={16} strokeWidth={1.5} /> Back to app
            </button>
            <div className="text-[14px] font-semibold pt-2 px-2.5 pb-0.5">Sessions</div>
            <nav className="flex flex-col gap-px">
              <button type="button" className={navRow(view === "new")} onClick={() => go("new")}>
                <Plus size={16} strokeWidth={1.5} /> New session
              </button>
              <button
                type="button"
                className={navRow(view === "sessions" || view === "report")}
                onClick={() => go("sessions")}
              >
                <FlaskConical size={16} strokeWidth={1.5} /> Sessions
                {sessions && (
                  <span className="ml-auto text-text-3 text-[12px]">{sessions.length}</span>
                )}
              </button>
              <button type="button" className={navRow()} onClick={() => go("runs")}>
                <Play size={16} strokeWidth={1.5} /> Runs
              </button>
              <button type="button" className={navRow()} onClick={() => go("quarantine")}>
                <ShieldAlert size={16} strokeWidth={1.5} /> Findings
              </button>
              <button type="button" className={navRow()} onClick={() => go("run-groups")}>
                <Layers size={16} strokeWidth={1.5} /> Run groups
              </button>
            </nav>
            <div className="text-[12px] font-semibold text-text-2 mt-4 mx-2.5 mb-1.5">
              Your sessions
            </div>
            {(sessions ?? []).slice(0, 6).map((s) => (
              <button
                type="button"
                key={s.id}
                className={sideSession(view === "session" && sessionId === s.id)}
                onClick={() => go("session", s.id)}
              >
                <StatusIcon status={s.status} />
                <span className="flex-1 min-w-0 flex flex-col">
                  <span className="truncate">{s.title}</span>
                  {view === "session" && (
                    <span className="truncate text-[11.5px] text-text-3">
                      <span
                        className={
                          s.status === "completed"
                            ? "text-[#2e9e5b] font-semibold"
                            : s.status === "running"
                              ? "text-amber font-semibold"
                              : s.status === "failed"
                                ? "text-red font-semibold"
                                : ""
                        }
                      >
                        {s.status === "completed"
                          ? "Complete"
                          : s.status === "running"
                            ? "Running"
                            : "Failed"}
                      </span>{" "}
                      · {s.platform} · {timeAgo(s.createdAt)}
                    </span>
                  )}
                </span>
              </button>
            ))}
            {sideBottom}
          </>
        ) : (
          <>
            <WorkspaceSwitcher settings={settings} onChanged={onWorkspaceChanged} />
            <button
              type="button"
              className="flex items-center gap-2 w-full h-9 mt-2 mb-3 px-2.5 border border-border rounded-md bg-surface text-text-2 text-[13.5px] text-left"
              onClick={onOpenPalette}
            >
              <Search size={15} strokeWidth={1.5} /> Search
              <kbd>Ctrl K</kbd>
            </button>
            <nav className="flex flex-col gap-px">
              {NAV.map(({ view: v, label, icon: Icon }) => (
                <button
                  type="button"
                  key={v}
                  className={navRow(
                    view === v || (v === "sessions" && (view === "session" || view === "report")),
                  )}
                  onClick={() => go(v)}
                >
                  <Icon size={16} strokeWidth={1.5} /> {label}
                  {v === "sessions" && sessions && (
                    <span className="ml-auto text-text-3 text-[12px]">{sessions.length}</span>
                  )}
                </button>
              ))}
            </nav>
            {sideBottom}
          </>
        )}
      </aside>
    </>
  );
}
