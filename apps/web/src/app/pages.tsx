import { Link, useParams } from "@tanstack/react-router";
import { ArrowRight, Layers } from "lucide-react";
import { EmptyState } from "../components/shared";
import { HomeView } from "../views/HomeView";
import { NewSession } from "../views/NewSession";
import { ReportView } from "../views/ReportView";
import { QuarantineView, RunsView } from "../views/RunsView";
import { SessionDetail } from "../views/SessionDetail";
import { SessionsView } from "../views/SessionsView";
import { SettingsView } from "../views/SettingsView";
import { useAppNav } from "./nav-context";

export function HomePage() {
  const { go, sessions, settings } = useAppNav();
  return <HomeView go={go} sessions={sessions} settings={settings} />;
}

export function NewSessionPage() {
  const { go, refreshSessions } = useAppNav();
  return <NewSession go={go} refresh={refreshSessions} />;
}

export function SessionsPage() {
  const { go, sessions } = useAppNav();
  return <SessionsView go={go} sessions={sessions} />;
}

export function SessionPage() {
  const { sessionId } = useParams({ from: "/sessions/$sessionId" });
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

export function ReportPage() {
  const { sessionId } = useParams({ from: "/sessions/$sessionId/report" });
  const { go } = useAppNav();
  return <ReportView key={sessionId} id={sessionId} go={go} />;
}

export function RunsPage() {
  const { go, sessions } = useAppNav();
  return <RunsView go={go} sessions={sessions} />;
}

export function RunGroupsPage() {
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

export function QuarantinePage() {
  const { sessions, refreshSessions } = useAppNav();
  return <QuarantineView sessions={sessions} refresh={refreshSessions} />;
}

export function SettingsPage() {
  const { settings, saveSettings } = useAppNav();
  if (!settings) return null;
  return <SettingsView settings={settings} onSaved={saveSettings} />;
}

export function NotFoundPage() {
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
