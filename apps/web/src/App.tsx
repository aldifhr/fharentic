import type { Settings } from "@fharentic/shared/types";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  FlaskConical,
  Layers,
  Menu,
  Play,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { EmptyState, type Go, NAV, StatusIcon, type View } from "./components/shared";
import { ErrorBanner, ErrorProvider, isAbortError, useErrors } from "./errors";
import { useSessions } from "./hooks";
import { timeAgo } from "./lib";
import { AnalyticsView } from "./views/AnalyticsView";
import { FeaturesView } from "./views/FeaturesView";
import { HomeView } from "./views/HomeView";
import { KnowledgeView } from "./views/KnowledgeView";
import { NewSession } from "./views/NewSession";
import { Palette } from "./views/Palette";
import { ReportView } from "./views/ReportView";
import { RulesView } from "./views/RulesView";
import { QuarantineView, RunsView } from "./views/RunsView";
import { SchedulesView } from "./views/SchedulesView";
import { SessionDetail } from "./views/SessionDetail";
import { SessionsView } from "./views/SessionsView";
import { SettingsView } from "./views/SettingsView";
import { TestsView } from "./views/TestsView";

export default function App() {
  return (
    <ErrorProvider>
      <Shell />
    </ErrorProvider>
  );
}

function Shell() {
  const { reportError } = useErrors();
  const [view, setView] = useState<View>("home");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const { sessions, refresh: refreshSessions } = useSessions();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [palette, setPalette] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    api
      .settings(ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) setSettings(data);
      })
      .catch((err) => {
        if (!isAbortError(err)) reportError("Could not load settings", err);
      });
    return () => ctrl.abort();
  }, [reportError]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go: Go = useCallback((v, id) => {
    setView(v);
    if (id) setSessionId(id);
    setSidebarOpen(false);
    window.scrollTo(0, 0);
  }, []);

  const titles: Record<View, string> = {
    home: "Home",
    new: "New session",
    sessions: "Sessions",
    session: "Session",
    report: "Report",
    runs: "Runs",
    "run-groups": "Run groups",
    quarantine: "Quarantine",
    tests: "Tests",
    schedules: "Schedules",
    analytics: "Analytics",
    features: "Feature map",
    rules: "Rules",
    knowledge: "Knowledge",
    settings: "Settings",
  };
  const usage = useMemo(() => {
    const done = (sessions ?? []).filter((s) => s.status === "completed").length;
    return Math.min(100, done * 8);
  }, [sessions]);
  const inSessionWorkspace = ["new", "sessions", "session", "report"].includes(view);
  const sideBottom = (
    <div className="side-bottom">
      <div className="usage-card">
        <div className="usage-head">
          <span>Simulated runs</span>
          <span>{usage}%</span>
        </div>
        <div className="usage-bar">
          <div style={{ width: `${usage}%` }} />
        </div>
        <p>v1 runs are simulated locally. Connect a provider to go live.</p>
      </div>
      <button type="button" className="nav-row" onClick={() => go("settings")}>
        <SettingsIcon size={16} strokeWidth={1.5} /> Settings
      </button>
      <button type="button" className="nav-row" onClick={() => go("knowledge")}>
        <CircleHelp size={16} strokeWidth={1.5} /> Help &amp; updates
      </button>
    </div>
  );

  return (
    <div className={`shell ${view === "session" ? "shell-detail" : ""}`}>
      {sidebarOpen && (
        <button
          type="button"
          className="scrim"
          aria-label="Close sidebar"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`} aria-label="Sidebar">
        {view === "settings" ? (
          <>
            <button type="button" className="nav-row" onClick={() => go("home")}>
              <ArrowLeft size={16} strokeWidth={1.5} /> Back to app
            </button>
            <div className="side-section">Account</div>
            <button type="button" className="nav-row selected">
              <SettingsIcon size={16} strokeWidth={1.5} /> Profile
            </button>
            <button
              type="button"
              className="nav-row"
              onClick={() => {
                setSidebarOpen(false);
                document.getElementById("providers")?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              <Sparkles size={16} strokeWidth={1.5} /> LLM providers
            </button>
            <div className="side-section">Workspace</div>
            <button type="button" className="nav-row" onClick={() => go("rules")}>
              <ClipboardList size={16} strokeWidth={1.5} /> Testing rules
            </button>
          </>
        ) : inSessionWorkspace ? (
          <>
            {view === "session" && (
              <>
                <button
                  type="button"
                  className="workspace-row"
                  disabled
                  aria-label="Workspace switcher — belum tersedia"
                  title="Belum tersedia"
                >
                  <span className="avatar-tile">
                    {(settings?.workspace ?? "f")[0].toUpperCase()}
                  </span>
                  <span className="workspace-name">{settings?.workspace ?? "faray"}</span>
                  <ChevronDown size={14} strokeWidth={1.5} />
                </button>
                <button type="button" className="search-row" onClick={() => setPalette(true)}>
                  <Search size={15} strokeWidth={1.5} /> Search
                  <kbd>Ctrl K</kbd>
                </button>
              </>
            )}
            <button type="button" className="nav-row" onClick={() => go("home")}>
              <ArrowLeft size={16} strokeWidth={1.5} /> Back to app
            </button>
            <div className="side-title">Sessions</div>
            <nav>
              <button
                type="button"
                className={`nav-row ${view === "new" ? "selected" : ""}`}
                onClick={() => go("new")}
              >
                <Plus size={16} strokeWidth={1.5} /> New session
              </button>
              <button
                type="button"
                className={`nav-row ${view === "sessions" || view === "report" ? "selected" : ""}`}
                onClick={() => go("sessions")}
              >
                <FlaskConical size={16} strokeWidth={1.5} /> Sessions
                {sessions && <span className="nav-count">{sessions.length}</span>}
              </button>
              <button type="button" className="nav-row" onClick={() => go("runs")}>
                <Play size={16} strokeWidth={1.5} /> Runs
              </button>
              <button type="button" className="nav-row" onClick={() => go("quarantine")}>
                <ShieldAlert size={16} strokeWidth={1.5} /> Findings
              </button>
              <button type="button" className="nav-row" onClick={() => go("run-groups")}>
                <Layers size={16} strokeWidth={1.5} /> Run groups
              </button>
            </nav>
            <div className="side-section">Your sessions</div>
            {(sessions ?? []).slice(0, 6).map((s) => (
              <button
                type="button"
                key={s.id}
                className={`side-session ${view === "session" && sessionId === s.id ? "selected" : ""}`}
                onClick={() => go("session", s.id)}
              >
                <StatusIcon status={s.status} />
                <span className="side-session-text">
                  <span className="side-session-name">{s.title}</span>
                  {view === "session" && (
                    <span className="side-session-meta">
                      <span className={`side-status ${s.status}`}>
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
            <button
              type="button"
              className="workspace-row"
              disabled
              aria-label="Workspace switcher — belum tersedia"
              title="Belum tersedia"
            >
              <span className="avatar-tile">{(settings?.workspace ?? "f")[0].toUpperCase()}</span>
              <span className="workspace-name">{settings?.workspace ?? "faray"}</span>
              <ChevronDown size={14} strokeWidth={1.5} />
            </button>
            <button type="button" className="search-row" onClick={() => setPalette(true)}>
              <Search size={15} strokeWidth={1.5} /> Search
              <kbd>Ctrl K</kbd>
            </button>
            <nav>
              {NAV.map(({ view: v, label, icon: Icon }) => (
                <button
                  type="button"
                  key={v}
                  className={`nav-row ${view === v || (v === "sessions" && (view === "session" || view === "report")) ? "selected" : ""}`}
                  onClick={() => go(v)}
                >
                  <Icon size={16} strokeWidth={1.5} /> {label}
                  {v === "sessions" && sessions && (
                    <span className="nav-count">{sessions.length}</span>
                  )}
                </button>
              ))}
            </nav>
            {sideBottom}
          </>
        )}
      </aside>

      <main className="main">
        <header
          className={`topbar ${
            view === "settings" ? "topbar-settings" : view === "session" ? "topbar-hidden" : ""
          }`}
        >
          <button
            type="button"
            className="icon-btn menu-btn"
            aria-label="Open sidebar"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={18} strokeWidth={1.5} />
          </button>
          <span className="crumb">{titles[view]}</span>
        </header>
        <ErrorBanner />

        {view === "home" && <HomeView go={go} sessions={sessions} settings={settings} />}
        {view === "new" && <NewSession go={go} refresh={refreshSessions} />}
        {view === "sessions" && <SessionsView go={go} sessions={sessions} />}
        {view === "session" && sessionId && (
          <SessionDetail
            key={sessionId}
            id={sessionId}
            go={go}
            refresh={refreshSessions}
            onMenu={() => setSidebarOpen(true)}
          />
        )}
        {view === "report" && sessionId && <ReportView key={sessionId} id={sessionId} go={go} />}
        {view === "runs" && <RunsView go={go} sessions={sessions} />}
        {view === "run-groups" && (
          <div className="page">
            <h1>Run groups</h1>
            <EmptyState
              icon={Layers}
              title="No run groups yet"
              desc="Group sessions to run them together on a schedule."
              action={
                <button type="button" className="btn-primary" onClick={() => go("new")}>
                  New session <ArrowRight size={15} />
                </button>
              }
            />
          </div>
        )}
        {view === "quarantine" && <QuarantineView sessions={sessions} refresh={refreshSessions} />}
        {view === "tests" && <TestsView />}
        {view === "schedules" && <SchedulesView />}
        {view === "analytics" && <AnalyticsView />}
        {view === "features" && <FeaturesView />}
        {view === "rules" && <RulesView />}
        {view === "knowledge" && <KnowledgeView />}
        {view === "settings" && settings && (
          <SettingsView settings={settings} onSaved={setSettings} />
        )}
      </main>

      {palette && <Palette close={() => setPalette(false)} go={go} sessions={sessions ?? []} />}
    </div>
  );
}
