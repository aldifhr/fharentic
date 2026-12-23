import type { Session, Settings, WorkspaceList } from "@fharentic/shared/types";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  FlaskConical,
  FolderPlus,
  Layers,
  Menu,
  Play,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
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

const VIEW_PATHS: Record<Exclude<View, "session" | "report">, string> = {
  home: "/",
  new: "/new",
  sessions: "/sessions",
  runs: "/runs",
  "run-groups": "/run-groups",
  quarantine: "/quarantine",
  tests: "/tests",
  schedules: "/schedules",
  analytics: "/analytics",
  features: "/features",
  rules: "/rules",
  knowledge: "/knowledge",
  settings: "/settings",
};

const PATH_VIEWS = new Map<string, View>(
  Object.entries(VIEW_PATHS).map(([view, path]) => [path, view as View]),
);

const pathFor = (view: View, id?: string | null): string => {
  if (view === "session") return id ? `/sessions/${encodeURIComponent(id)}` : "/sessions";
  if (view === "report") return id ? `/sessions/${encodeURIComponent(id)}/report` : "/sessions";
  return VIEW_PATHS[view];
};

/** Map a URL pathname back to a view (unknown paths fall back to home). */
const routeFromPath = (pathname: string): { view: View; sessionId: string | null } => {
  const clean = pathname.replace(/\/+$/, "") || "/";
  const [, first, second, third] = clean.split("/");
  if (first === "sessions" && second) {
    let id = second;
    try {
      id = decodeURIComponent(second);
    } catch {
      // Keep the raw segment.
    }
    return { view: third === "report" ? "report" : "session", sessionId: id };
  }
  return { view: PATH_VIEWS.get(clean) ?? "home", sessionId: null };
};

const NAV_ROW =
  "flex items-center gap-2.5 w-full h-9 px-2.5 rounded-md font-medium text-left hover:bg-hover";
const navRow = (selected = false) => `${NAV_ROW}${selected ? " bg-hover" : ""}`;

const SIDE_SESSION =
  "flex items-center gap-2 w-full min-h-8 px-2.5 py-1 rounded-md text-[13px] text-left text-text-2 hover:bg-hover hover:text-text";
const sideSession = (selected = false) =>
  `${SIDE_SESSION}${selected ? " bg-hover text-text" : ""}`;

// --- TanStack Router route tree ---------------------------------------------

interface AppNav {
  go: Go;
  sessions: Session[] | null;
  settings: Settings | null;
  refreshSessions: () => Promise<void>;
  saveSettings: (next: Settings) => void;
  openSidebar: () => void;
}

const AppNavContext = createContext<AppNav | null>(null);

const useAppNav = (): AppNav => {
  const nav = useContext(AppNavContext);
  if (!nav) throw new Error("useAppNav must be used inside the app layout");
  return nav;
};

const rootRoute = createRootRoute({ component: AppLayout, notFoundComponent: NotFoundPage });
const homeRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: HomePage });
const newSessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/new",
  component: NewSessionPage,
});
const sessionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sessions",
  component: SessionsPage,
});
const sessionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sessions/$sessionId",
  component: SessionPage,
});
const reportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sessions/$sessionId/report",
  component: ReportPage,
});
const runsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/runs", component: RunsPage });
const runGroupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/run-groups",
  component: RunGroupsPage,
});
const quarantineRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/quarantine",
  component: QuarantinePage,
});
const testsRoute = createRoute({ getParentRoute: () => rootRoute, path: "/tests", component: TestsView });
const schedulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/schedules",
  component: SchedulesView,
});
const analyticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/analytics",
  component: AnalyticsView,
});
const featuresRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/features",
  component: FeaturesView,
});
const rulesRoute = createRoute({ getParentRoute: () => rootRoute, path: "/rules", component: RulesView });
const knowledgeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/knowledge",
  component: KnowledgeView,
});
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  component: SettingsPage,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  newSessionRoute,
  sessionsRoute,
  sessionRoute,
  reportRoute,
  runsRoute,
  runGroupsRoute,
  quarantineRoute,
  testsRoute,
  schedulesRoute,
  analyticsRoute,
  featuresRoute,
  rulesRoute,
  knowledgeRoute,
  settingsRoute,
]);

const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

export default function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
      }),
  );
  return (
    <ErrorProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ErrorProvider>
  );
}

function AppLayout() {
  const { reportError } = useErrors();
  const navigate = useNavigate();
  const location = useLocation();
  const { view, sessionId } = useMemo(() => routeFromPath(location.pathname), [location.pathname]);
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

  const go: Go = useCallback(
    (v, id) => {
      setSidebarOpen(false);
      window.scrollTo(0, 0);
      void navigate({ to: pathFor(v, id) as "/" });
    },
    [navigate],
  );

  const saveSettings = useCallback(
    (next: Settings) => {
      setSettings(next);
      void refreshSessions();
    },
    [refreshSessions],
  );

  const onWorkspaceChanged = useCallback(
    (list: WorkspaceList) => {
      setSettings((prev) =>
        prev ? { ...prev, workspace: list.current, workspaces: list.workspaces } : prev,
      );
      // A session from the previous workspace is no longer reachable.
      if (view === "session" || view === "report") go("sessions");
      void refreshSessions();
    },
    [go, refreshSessions, view],
  );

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
    <div className="flex min-h-screen">
      {sidebarOpen && (
        <button
          type="button"
          className="hidden max-[760px]:block max-[760px]:fixed max-[760px]:inset-0 max-[760px]:bg-[rgba(28,28,26,0.35)] max-[760px]:z-[39]"
          aria-label="Close sidebar"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        className={`shrink-0 ${
          view === "session"
            ? "w-[185px] basis-[185px] p-[10px_8px]"
            : "w-[255px] basis-[255px] p-3"
        } bg-paper border-r border-border flex flex-col gap-px sticky top-0 h-screen overflow-y-auto max-[760px]:fixed max-[760px]:left-0 max-[760px]:top-0 max-[760px]:z-40 max-[760px]:w-[min(255px,85vw)] max-[760px]:basis-[min(255px,85vw)] max-[760px]:transition-transform max-[760px]:duration-200 max-[760px]:shadow-[0_0_40px_rgba(0,0,0,0.18)] ${
          sidebarOpen ? "max-[760px]:translate-x-0" : "max-[760px]:-translate-x-full"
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
                setSidebarOpen(false);
                document.getElementById("providers")?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              <Sparkles size={16} strokeWidth={1.5} /> LLM providers
            </button>
            <div className="text-[12px] font-semibold text-text-2 mt-4 mx-2.5 mb-1.5">Workspace</div>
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
                  onClick={() => setPalette(true)}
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
              <button
                type="button"
                className={navRow(view === "new")}
                onClick={() => go("new")}
              >
                <Plus size={16} strokeWidth={1.5} /> New session
              </button>
              <button
                type="button"
                className={navRow(view === "sessions" || view === "report")}
                onClick={() => go("sessions")}
              >
                <FlaskConical size={16} strokeWidth={1.5} /> Sessions
                {sessions && <span className="ml-auto text-text-3 text-[12px]">{sessions.length}</span>}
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
            <div className="text-[12px] font-semibold text-text-2 mt-4 mx-2.5 mb-1.5">Your sessions</div>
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
              onClick={() => setPalette(true)}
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

      <main className="flex-1 min-w-0 bg-panel">
        <header
          className={`h-[60px] border-b border-border items-center gap-3 px-8 sticky top-0 bg-panel z-[5] max-[760px]:px-4 ${
            view === "settings"
              ? "hidden max-[760px]:flex"
              : view === "session"
                ? "hidden"
                : "flex"
          }`}
        >
          <button
            type="button"
            className="hidden max-[760px]:grid w-8 h-8 place-items-center rounded-md text-text-2 hover:bg-hover hover:text-text"
            aria-label="Open sidebar"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={18} strokeWidth={1.5} />
          </button>
          <span className="text-[14px] font-medium">{titles[view]}</span>
        </header>
        <ErrorBanner />

        <AppNavContext.Provider
          value={{
            go,
            sessions,
            settings,
            refreshSessions,
            saveSettings,
            openSidebar: () => setSidebarOpen(true),
          }}
        >
          <Outlet />
        </AppNavContext.Provider>
      </main>

      {palette && <Palette close={() => setPalette(false)} go={go} sessions={sessions ?? []} />}
    </div>
  );
}

function HomePage() {
  const { go, sessions, settings } = useAppNav();
  return <HomeView go={go} sessions={sessions} settings={settings} />;
}

function NewSessionPage() {
  const { go, refreshSessions } = useAppNav();
  return <NewSession go={go} refresh={refreshSessions} />;
}

function SessionsPage() {
  const { go, sessions } = useAppNav();
  return <SessionsView go={go} sessions={sessions} />;
}

function SessionPage() {
  const { sessionId } = sessionRoute.useParams();
  const { go, refreshSessions, openSidebar } = useAppNav();
  return (
    <SessionDetail
      key={sessionId}
      id={sessionId}
      go={go}
      refresh={refreshSessions}
      onMenu={openSidebar}
    />
  );
}

function ReportPage() {
  const { sessionId } = reportRoute.useParams();
  const { go } = useAppNav();
  return <ReportView key={sessionId} id={sessionId} go={go} />;
}

function RunsPage() {
  const { go, sessions } = useAppNav();
  return <RunsView go={go} sessions={sessions} />;
}

function RunGroupsPage() {
  const { go } = useAppNav();
  return (
    <div className="p-8 max-w-[964px] mx-auto max-[760px]:p-[22px_16px_32px]">
      <h1>Run groups</h1>
      <EmptyState
        icon={Layers}
        title="No run groups yet"
        desc="Group sessions to run them together on a schedule."
        action={
          <button
            type="button"
            className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-[14px] font-semibold rounded-md no-underline justify-center hover:bg-lime-hover"
            onClick={() => go("new")}
          >
            New session <ArrowRight size={15} />
          </button>
        }
      />
    </div>
  );
}

function QuarantinePage() {
  const { sessions, refreshSessions } = useAppNav();
  return <QuarantineView sessions={sessions} refresh={refreshSessions} />;
}

function SettingsPage() {
  const { settings, saveSettings } = useAppNav();
  if (!settings) return null;
  return <SettingsView settings={settings} onSaved={saveSettings} />;
}

function NotFoundPage() {
  return (
    <div className="p-8 max-w-[964px] mx-auto max-[760px]:p-[22px_16px_32px]">
      <h1>Page not found</h1>
      <p className="text-text-2 max-w-[600px] mb-5 leading-[1.55]">There is nothing at this URL.</p>
      <Link
        to="/"
        className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-[14px] font-semibold rounded-md no-underline justify-center hover:bg-lime-hover"
      >
        Back to home
      </Link>
    </div>
  );
}

/**
 * Sidebar workspace switcher: lists every workspace, switches the active one,
 * and creates new ones inline. With no workspace yet it says so and offers
 * creation instead of pretending there is something to switch to.
 */
function WorkspaceSwitcher({
  settings,
  onChanged,
}: {
  settings: Settings | null;
  onChanged: (list: WorkspaceList) => void;
}) {
  const { run } = useErrors();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const workspace = settings?.workspace?.trim() ?? "";
  const workspaces = useMemo(
    () => [...new Set([...(settings?.workspaces ?? []), workspace].filter(Boolean))],
    [settings?.workspaces, workspace],
  );
  const initial = (workspace || "W")[0].toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  const apply = (list: WorkspaceList) => {
    onChanged(list);
    setOpen(false);
    setCreating(false);
    setName("");
  };

  const switchTo = async (target: string) => {
    if (target === workspace || busy) {
      setOpen(false);
      return;
    }
    setBusy(true);
    const result = await run("Could not switch workspace", () => api.switchWorkspace(target));
    setBusy(false);
    if (result.ok) apply(result.value);
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const result = await run("Could not create workspace", () => api.createWorkspace(trimmed));
    setBusy(false);
    if (result.ok) apply(result.value);
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="flex items-center gap-[9px] w-full h-9 px-2 rounded-md text-left text-[14px] font-semibold hover:bg-hover disabled:cursor-default disabled:text-inherit disabled:opacity-100 disabled:hover:bg-transparent"
        aria-label="Workspace switcher"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="w-6 h-6 rounded-md bg-text text-white grid place-items-center text-[12px] font-bold">
          {initial}
        </span>
        <span className="flex-1 truncate">{workspace || "No workspace"}</span>
        <ChevronDown size={14} strokeWidth={1.5} />
      </button>
      {open && (
        <div
          className="absolute top-[calc(100%+4px)] inset-x-0 z-30 p-1.5 border border-border rounded-md bg-surface shadow-[0_10px_28px_rgba(28,28,26,0.14)]"
          role="menu"
          aria-label="Workspaces"
        >
          <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-[0.04em] uppercase text-text-3">
            Workspaces
          </div>
          {workspaces.length === 0 ? (
            <div className="pt-1.5 px-2 pb-2.5">
              <p className="m-0 mb-[3px] text-[13px] font-semibold">No workspace created yet.</p>
              <p className="m-0 text-[12.5px] text-text-2">
                Create a workspace first to organize sessions, findings, and reports.
              </p>
            </div>
          ) : (
            workspaces.map((w) => (
              <button
                key={w}
                type="button"
                role="menuitemradio"
                aria-checked={w === workspace}
                className={`flex items-center gap-[9px] w-full py-[7px] px-2 rounded-md text-left text-[13.5px] hover:bg-hover disabled:opacity-[0.55] disabled:cursor-default ${w === workspace ? "bg-hover" : ""}`}
                onClick={() => void switchTo(w)}
                disabled={busy}
              >
                <span className="w-6 h-6 rounded-md bg-text text-white grid place-items-center text-[12px] font-bold">
                  {w[0].toUpperCase()}
                </span>
                <span className="flex flex-1 min-w-0 flex-col">
                  <span className="truncate font-semibold">{w}</span>
                  {w === workspace && (
                    <span className="text-[11.5px] text-text-2">Active workspace</span>
                  )}
                </span>
                {w === workspace && <Check size={14} strokeWidth={1.5} />}
              </button>
            ))
          )}
          {creating ? (
            <form
              className="flex gap-1.5 pt-1.5 px-1 pb-0.5"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <input
                ref={inputRef}
                className="flex-1 min-w-0 h-[30px] px-2 border border-border rounded-md bg-surface [font-family:inherit] text-[13px]"
                value={name}
                maxLength={200}
                placeholder="Workspace name"
                aria-label="New workspace name"
                onChange={(e) => setName(e.target.value)}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-[7px] h-[30px] px-3 bg-lime text-black text-[13px] font-semibold rounded-md no-underline justify-center hover:bg-lime-hover"
                disabled={busy || !name.trim()}
              >
                Create
              </button>
            </form>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="flex items-center gap-[9px] w-full py-[7px] px-2 rounded-md text-left text-[13.5px] hover:bg-hover disabled:opacity-[0.55] disabled:cursor-default"
              onClick={() => setCreating(true)}
            >
              <FolderPlus size={14} strokeWidth={1.5} /> Create new workspace
            </button>
          )}
        </div>
      )}
    </div>
  );
}
