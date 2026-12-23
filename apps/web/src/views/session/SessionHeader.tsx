import type { Session } from "@fharentic/shared/types";
import { Globe, Menu, PanelRight, Trash2 } from "lucide-react";
import { StatusIcon } from "../../components/status";
import { BTN_OUTLINE_SM, ICON_BTN } from "./styles";

export function SessionHeader({
  session,
  paneOpen,
  onTogglePane,
  onMenu,
  onExportReport,
  onDelete,
}: {
  session: Session;
  paneOpen: boolean;
  onTogglePane: () => void;
  onMenu?: () => void;
  onExportReport: () => void;
  onDelete: () => void;
}) {
  return (
    <header className="flex h-11 flex-none items-center gap-2.5 border-b border-border bg-panel px-4 max-[760px]:gap-2 max-[760px]:px-3">
      {onMenu && (
        <button
          type="button"
          className={`${ICON_BTN} hidden max-[760px]:grid`}
          aria-label="Open sidebar"
          onClick={onMenu}
        >
          <Menu size={17} strokeWidth={1.5} />
        </button>
      )}
      <StatusIcon status={session.status} />
      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em]">
        {session.title}
      </span>
      <span className="inline-flex h-6 items-center gap-[5px] whitespace-nowrap rounded-[6px] border border-border bg-surface px-2 text-xs font-medium text-text-2 max-[760px]:hidden">
        <Globe size={13} strokeWidth={1.5} /> {session.platform}
      </span>
      <span className="flex-1" />
      <button type="button" className={BTN_OUTLINE_SM} onClick={onExportReport}>
        Export report
      </button>
      <button
        type="button"
        className={ICON_BTN}
        aria-label="Delete session"
        title="Delete session"
        onClick={onDelete}
      >
        <Trash2 size={16} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className={ICON_BTN}
        aria-label={paneOpen ? "Hide panel" : "Show panel"}
        aria-pressed={paneOpen}
        onClick={onTogglePane}
      >
        <PanelRight size={16} strokeWidth={1.5} />
      </button>
    </header>
  );
}
