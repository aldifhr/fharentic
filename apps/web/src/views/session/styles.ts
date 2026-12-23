export const ICON_BTN =
  "grid size-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-[0.45] disabled:hover:bg-transparent disabled:hover:text-text-2";
export const BTN_OUTLINE_SM =
  "inline-flex h-[29px] items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-border bg-surface px-[11px] text-[13px] font-medium text-text no-underline hover:bg-paper";
export const META = "text-[12.5px] leading-[1.45] text-text-2";
export const FIELD_LABEL = "flex flex-col gap-[5px] text-[13px] font-medium";
export const FIELD_CONTROL =
  "w-full min-w-0 rounded-[6px] border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3";
export const TC_BTN_ON: Record<string, string> = {
  pass: "border-[#c4e59a] bg-lime-tint text-green",
  fail: "border-[#f0c4c2] bg-red-tint text-[#b3261e]",
  blocked: "border-[#ecd9b8] bg-amber-tint text-amber",
  untested: "border-border bg-hover text-text",
};
