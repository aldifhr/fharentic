import type { Settings, WorkspaceList } from "@fharentic/shared/types";
import { Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { Menu } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../api";
import type { Go } from "../components/nav";
import { Sidebar } from "../components/Sidebar";
import { ErrorBanner, isAbortError, useErrors } from "../errors";
import { useSessions } from "../hooks";
import { useUiStore } from "../ui-store";
import { Palette } from "../views/Palette";
import { AppNavContext } from "./nav-context";
import { pathFor, routeFromPath, VIEW_TITLES } from "./navigation";

export function AppLayout() {
  const { reportError } = useErrors();
  const navigate = useNavigate();
  const location = useLocation();
  const { view, sessionId } = useMemo(() => routeFromPath(location.pathname), [location.pathname]);
  const { sessions, refresh: refreshSessions } = useSessions();
  const [settings, setSettings] = useState<Settings | null>(null);
  const {
    paletteOpen: palette,
    setPaletteOpen: setPalette,
    sidebarOpen,
    setSidebarOpen,
    togglePalette,
  } = useUiStore();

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
        togglePalette();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePalette]);

  const go: Go = useCallback(
    (v, id) => {
      setSidebarOpen(false);
      window.scrollTo(0, 0);
      void navigate({ to: pathFor(v, id) as "/" });
    },
    [navigate, setSidebarOpen],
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

  return (
    <div className="flex min-h-screen">
      <Sidebar
        view={view}
        sessionId={sessionId}
        sessions={sessions}
        settings={settings}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onOpenPalette={() => setPalette(true)}
        go={go}
        onWorkspaceChanged={onWorkspaceChanged}
      />

      <main className="flex-1 min-w-0 bg-panel">
        <header
          className={`h-[60px] border-b border-border items-center gap-3 px-8 sticky top-0 bg-panel z-[5] max-[760px]:px-4 ${
            view === "settings" ? "hidden max-[760px]:flex" : view === "session" ? "hidden" : "flex"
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
          <span className="text-[14px] font-medium">{VIEW_TITLES[view]}</span>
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
