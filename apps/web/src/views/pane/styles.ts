export const ICON_BTN =
  "grid size-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-[0.45] disabled:hover:bg-transparent disabled:hover:text-text-2";
export const BTN_OUTLINE_SM =
  "inline-flex h-[29px] items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-border bg-surface px-[11px] text-[13px] font-medium text-text no-underline hover:bg-paper";
export const META = "text-[12.5px] leading-[1.45] text-text-2";
export const MONO = "font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]";
export const PANE_TAB =
  "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[6px] px-[11px] text-[13.5px] font-medium hover:bg-hover";
export const STATUS_OUTLINE =
  "inline-flex h-6 items-center gap-[5px] whitespace-nowrap rounded-full border bg-surface px-[9px] text-xs font-semibold";
export const STATUS_TONE: Record<string, string> = {
  finished: "border-[#bfe3cf] text-[#2e9e5b]",
  failed: "border-[#f0c4c2] text-[#b3261e]",
  blocked: "border-[#ecd9b8] text-amber",
  running: "border-[#ecd9b8] text-amber",
  idle: "border-border-strong text-[#8a8a82]",
};
export const LOG_TABLE =
  "min-w-0 text-[13px] [&_th]:px-2 [&_th]:py-[7px] [&_td]:h-8 [&_td]:px-2 [&_td]:py-0 [&_td]:align-middle";
export const SEARCH_BOX =
  "mb-1.5 flex h-[38px] items-center gap-[9px] rounded-card border border-border bg-surface px-3 text-text-2";
export const SEARCH_INPUT =
  "min-w-0 flex-1 border-0 bg-transparent [font:inherit] focus:outline-none";
export const FINDING_ROW =
  "mb-2 flex w-full items-center gap-2.5 rounded-card border border-border bg-surface px-3.5 py-3 text-left hover:bg-panel";
export const FINDING_ROW_TITLE =
  "min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold";
export const PANE_DETAIL =
  "overflow-y-auto px-6 pt-[18px] pb-7 max-[760px]:px-4 max-[760px]:pt-4 max-[760px]:pb-6";
export const PANE_DETAIL_TITLE =
  "mt-0 mb-1.5 text-xl font-semibold leading-[1.3] tracking-[-0.02em]";
export const PANE_SECTION = "mt-[22px] mb-2 text-[15px] font-semibold";
export const PANE_PROSE =
  "whitespace-pre-wrap text-sm leading-[1.6] text-text-2 [overflow-wrap:anywhere]";
export const RESULT_P = "mt-1 mb-0 text-sm leading-[1.55] text-text-2 [overflow-wrap:anywhere]";
