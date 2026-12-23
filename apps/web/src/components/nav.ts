import {
  Activity,
  BookOpen,
  CalendarClock,
  ClipboardList,
  FlaskConical,
  Home,
  ListChecks,
  Map as MapIcon,
  Play,
  Plus,
  ShieldAlert,
} from "lucide-react";

export type View =
  | "home"
  | "new"
  | "sessions"
  | "session"
  | "report"
  | "runs"
  | "run-groups"
  | "quarantine"
  | "tests"
  | "schedules"
  | "analytics"
  | "features"
  | "rules"
  | "knowledge"
  | "settings";

export type Go = (v: View, id?: string) => void;

export const NAV: { view: View; label: string; icon: typeof Home }[] = [
  { view: "home", label: "Home", icon: Home },
  { view: "new", label: "New session", icon: Plus },
  { view: "sessions", label: "Sessions", icon: FlaskConical },
  { view: "runs", label: "Runs", icon: Play },
  { view: "tests", label: "Tests", icon: ListChecks },
  { view: "schedules", label: "Schedules", icon: CalendarClock },
  { view: "analytics", label: "Analytics", icon: Activity },
  { view: "quarantine", label: "Quarantine", icon: ShieldAlert },
  { view: "features", label: "Features", icon: MapIcon },
  { view: "rules", label: "Rules", icon: ClipboardList },
  { view: "knowledge", label: "Knowledge", icon: BookOpen },
];
