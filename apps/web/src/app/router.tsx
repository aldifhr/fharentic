import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { AnalyticsView } from "../views/AnalyticsView";
import { FeaturesView } from "../views/FeaturesView";
import { KnowledgeView } from "../views/KnowledgeView";
import { RulesView } from "../views/RulesView";
import { SchedulesView } from "../views/SchedulesView";
import { TestsView } from "../views/TestsView";
import { AppLayout } from "./layout";
import {
  HomePage,
  NewSessionPage,
  NotFoundPage,
  QuarantinePage,
  ReportPage,
  RunGroupsPage,
  RunsPage,
  SessionPage,
  SessionsPage,
  SettingsPage,
} from "./pages";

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
const runsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/runs",
  component: RunsPage,
});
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
const testsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tests",
  component: TestsView,
});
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
const rulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/rules",
  component: RulesView,
});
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

export const router = createRouter({ routeTree });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
