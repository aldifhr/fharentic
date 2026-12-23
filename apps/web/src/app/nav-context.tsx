import type { Session, Settings } from "@fharentic/shared/types";
import { createContext, useContext } from "react";
import type { Go } from "../components/nav";

export interface AppNav {
  go: Go;
  sessions: Session[] | null;
  settings: Settings | null;
  refreshSessions: () => Promise<void>;
  saveSettings: (next: Settings) => void;
  openSidebar: () => void;
}

export const AppNavContext = createContext<AppNav | null>(null);

export const useAppNav = (): AppNav => {
  const nav = useContext(AppNavContext);
  if (!nav) throw new Error("useAppNav must be used inside the app layout");
  return nav;
};
