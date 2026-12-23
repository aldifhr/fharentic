import type { Settings, WorkspaceList } from "@fharentic/shared/types";
import { Check, ChevronDown, FolderPlus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { useErrors } from "../errors";

/**
 * Sidebar workspace switcher: lists every workspace, switches the active one,
 * and creates new ones inline. With no workspace yet it says so and offers
 * creation instead of pretending there is something to switch to.
 */
export function WorkspaceSwitcher({
  settings,
  onChanged,
}: {
  settings: Settings | null;
  onChanged: (list: WorkspaceList) => void;
}) {
  const { run } = useErrors();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const workspace = settings?.workspace?.trim() ?? "";
  const workspaces = useMemo(
    () => [...new Set([...(settings?.workspaces ?? []), workspace].filter(Boolean))],
    [settings?.workspaces, workspace],
  );
  const initial = (workspace || "W")[0].toUpperCase();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  const apply = (list: WorkspaceList) => {
    onChanged(list);
    setOpen(false);
    setCreating(false);
    setName("");
  };

  const switchTo = async (target: string) => {
    if (target === workspace || busy) {
      setOpen(false);
      return;
    }
    setBusy(true);
    const result = await run("Could not switch workspace", () => api.switchWorkspace(target));
    setBusy(false);
    if (result.ok) apply(result.value);
  };

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    const result = await run("Could not create workspace", () => api.createWorkspace(trimmed));
    setBusy(false);
    if (result.ok) apply(result.value);
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        className="flex items-center gap-[9px] w-full h-9 px-2 rounded-md text-left text-[14px] font-semibold hover:bg-hover disabled:cursor-default disabled:text-inherit disabled:opacity-100 disabled:hover:bg-transparent"
        aria-label="Workspace switcher"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="w-6 h-6 rounded-md bg-text text-white grid place-items-center text-[12px] font-bold">
          {initial}
        </span>
        <span className="flex-1 truncate">{workspace || "No workspace"}</span>
        <ChevronDown size={14} strokeWidth={1.5} />
      </button>
      {open && (
        <div
          className="absolute top-[calc(100%+4px)] inset-x-0 z-30 p-1.5 border border-border rounded-md bg-surface shadow-[0_10px_28px_rgba(28,28,26,0.14)]"
          role="menu"
          aria-label="Workspaces"
        >
          <div className="px-2 pt-1 pb-1.5 text-[11px] font-semibold tracking-[0.04em] uppercase text-text-3">
            Workspaces
          </div>
          {workspaces.length === 0 ? (
            <div className="pt-1.5 px-2 pb-2.5">
              <p className="m-0 mb-[3px] text-[13px] font-semibold">No workspace created yet.</p>
              <p className="m-0 text-[12.5px] text-text-2">
                Create a workspace first to organize sessions, findings, and reports.
              </p>
            </div>
          ) : (
            workspaces.map((w) => (
              <button
                key={w}
                type="button"
                role="menuitemradio"
                aria-checked={w === workspace}
                className={`flex items-center gap-[9px] w-full py-[7px] px-2 rounded-md text-left text-[13.5px] hover:bg-hover disabled:opacity-[0.55] disabled:cursor-default ${w === workspace ? "bg-hover" : ""}`}
                onClick={() => void switchTo(w)}
                disabled={busy}
              >
                <span className="w-6 h-6 rounded-md bg-text text-white grid place-items-center text-[12px] font-bold">
                  {w[0].toUpperCase()}
                </span>
                <span className="flex flex-1 min-w-0 flex-col">
                  <span className="truncate font-semibold">{w}</span>
                  {w === workspace && (
                    <span className="text-[11.5px] text-text-2">Active workspace</span>
                  )}
                </span>
                {w === workspace && <Check size={14} strokeWidth={1.5} />}
              </button>
            ))
          )}
          {creating ? (
            <form
              className="flex gap-1.5 pt-1.5 px-1 pb-0.5"
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <input
                ref={inputRef}
                className="flex-1 min-w-0 h-[30px] px-2 border border-border rounded-md bg-surface [font-family:inherit] text-[13px]"
                value={name}
                maxLength={200}
                placeholder="Workspace name"
                aria-label="New workspace name"
                onChange={(e) => setName(e.target.value)}
              />
              <button
                type="submit"
                className="inline-flex items-center gap-[7px] h-[30px] px-3 bg-lime text-black text-[13px] font-semibold rounded-md no-underline justify-center hover:bg-lime-hover"
                disabled={busy || !name.trim()}
              >
                Create
              </button>
            </form>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="flex items-center gap-[9px] w-full py-[7px] px-2 rounded-md text-left text-[13.5px] hover:bg-hover disabled:opacity-[0.55] disabled:cursor-default"
              onClick={() => setCreating(true)}
            >
              <FolderPlus size={14} strokeWidth={1.5} /> Create new workspace
            </button>
          )}
        </div>
      )}
    </div>
  );
}
