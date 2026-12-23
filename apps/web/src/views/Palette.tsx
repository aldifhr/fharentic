import type { Session } from "@fharentic/shared/types";
import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Go, NAV } from "../components/shared";

interface PaletteItem {
  /** Unique even when two sessions share a title. */
  id: string;
  group: string;
  label: string;
  hint: string;
  run: () => void;
}

export function Palette({
  close,
  go,
  sessions,
}: {
  close: () => void;
  go: Go;
  sessions: Session[];
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo<PaletteItem[]>(() => {
    const nav = NAV.map((n) => ({
      id: `nav:${n.view}`,
      group: "Navigation",
      label: n.label,
      hint: "",
      run: () => go(n.view),
    }));
    const actions = [
      { id: "action:new", group: "Actions", label: "New session", hint: "", run: () => go("new") },
      {
        id: "action:settings",
        group: "Actions",
        label: "Open settings & providers",
        hint: "",
        run: () => go("settings"),
      },
      {
        id: "action:run-groups",
        group: "Actions",
        label: "View run groups",
        hint: "",
        run: () => go("run-groups"),
      },
    ];
    const sess = sessions.slice(0, 6).map((s) => ({
      id: `session:${s.id}`,
      group: "Sessions",
      label: s.title,
      hint: s.status,
      run: () => go("session", s.id),
    }));
    return [...nav, ...actions, ...sess].filter((i) =>
      i.label.toLowerCase().includes(query.toLowerCase()),
    );
  }, [query, go, sessions]);

  const pick = (i: number) => {
    const item = items[i];
    if (item) {
      item.run();
      close();
    }
  };
  let lastGroup = "";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click-to-close is supplementary; Escape in the palette input is the keyboard path
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[rgba(28,31,24,0.35)] pt-[12vh]"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div
        className="w-[min(640px,calc(100vw-32px))] overflow-hidden rounded-xl border border-border bg-surface shadow-[0_24px_64px_rgba(28,31,24,0.25)]"
        role="dialog"
        aria-label="Command palette"
      >
        <div className="flex items-center gap-2.5 border-b border-border px-4 py-3 text-text-2">
          <Search size={16} strokeWidth={1.5} />
          <input
            className="min-w-0 flex-1 border-0 bg-transparent text-[15px] [font:inherit] focus:outline-none"
            ref={inputRef}
            value={query}
            placeholder="Search or jump to…"
            aria-label="Command palette search"
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex(Math.min(items.length - 1, index + 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex(Math.max(0, index - 1));
              }
              if (e.key === "Enter") pick(index);
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-2">
          {items.length === 0 && (
            <p className="px-2.5 py-3.5 text-[12.5px] leading-[1.45] text-text-2">No matches.</p>
          )}
          {items.map((item, i) => {
            const head = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={item.id}>
                {head && (
                  <div className="px-2.5 pt-2.5 pb-1 text-[11.5px] font-semibold text-text-3">
                    {head}
                  </div>
                )}
                <button
                  type="button"
                  className={`flex min-h-9 w-full items-center justify-between gap-3 rounded-sm px-2.5 py-[7px] text-left ${i === index ? "bg-hover" : ""}`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => pick(i)}
                >
                  <span>{item.label}</span>
                  {item.hint && (
                    <span className="text-[12.5px] leading-[1.45] text-text-2">{item.hint}</span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
