import type { View } from "../components/nav";

export const VIEW_PATHS: Record<Exclude<View, "session" | "report">, string> = {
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

export const pathFor = (view: View, id?: string | null): string => {
  if (view === "session") return id ? `/sessions/${encodeURIComponent(id)}` : "/sessions";
  if (view === "report") return id ? `/sessions/${encodeURIComponent(id)}/report` : "/sessions";
  return VIEW_PATHS[view];
};

/** Map a URL pathname back to a view (unknown paths fall back to home). */
export const routeFromPath = (pathname: string): { view: View; sessionId: string | null } => {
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

export const VIEW_TITLES: Record<View, string> = {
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
