import { type ReactNode, useRef } from "react";

export interface TabDef {
  id: string;
  label: ReactNode;
  count?: number;
}

/**
 * WAI-ARIA tablist pattern: roving tabIndex (only the selected tab is in the
 * tab order), ArrowLeft/ArrowRight/Home/End move focus and selection
 * (automatic activation), aria-selected tracks the active tab.
 */
export function TabList({
  label,
  tabs,
  value,
  onChange,
  variant = "segmented",
}: {
  label: string;
  tabs: TabDef[];
  value: string;
  onChange: (id: string) => void;
  variant?: "segmented" | "underline";
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const underline = variant === "underline";
  const listClass = underline
    ? "mb-5 flex gap-5 border-b border-border"
    : "mb-4 inline-flex max-w-full flex-wrap gap-0.5 rounded-full border border-border bg-paper p-[3px]";
  const tabClass = underline
    ? "inline-flex items-center gap-1.5 px-0.5 py-2 font-medium text-text-2"
    : "inline-flex h-7 items-center gap-1.5 rounded-full px-[13px] text-[13.5px] font-medium text-text-2";
  const selectedClass = underline
    ? "text-text shadow-[inset_0_-2px_0_var(--text)]"
    : "bg-surface text-text shadow-[0_0_0_1px_var(--border)]";

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };

  return (
    <div className={listClass} role="tablist" aria-label={label}>
      {tabs.map((tab, i) => (
        <button
          type="button"
          key={tab.id}
          ref={(el) => {
            refs.current[i] = el;
          }}
          role="tab"
          aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1}
          className={`${tabClass} ${value === tab.id ? selectedClass : ""}`}
          onClick={() => onChange(tab.id)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {tab.label}
          {tab.count !== undefined && <span className="text-xs text-text-3">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}
