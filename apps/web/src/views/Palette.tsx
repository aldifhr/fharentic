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
      className="palette-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="palette" role="dialog" aria-label="Command palette">
        <div className="palette-input">
          <Search size={16} strokeWidth={1.5} />
          <input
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
        <div className="palette-list">
          {items.length === 0 && <p className="meta palette-empty">No matches.</p>}
          {items.map((item, i) => {
            const head = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={item.id}>
                {head && <div className="palette-group">{head}</div>}
                <button
                  type="button"
                  className={`palette-item ${i === index ? "on" : ""}`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => pick(i)}
                >
                  <span>{item.label}</span>
                  {item.hint && <span className="meta">{item.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
