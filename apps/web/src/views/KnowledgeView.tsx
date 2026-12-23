import type { KnowledgeEntry } from "@fharentic/shared/types";
import { BookOpen } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { isAbortError, useErrors } from "../errors";

export function KnowledgeView() {
  const { run, reportError } = useErrors();
  const [entries, setEntries] = useState<KnowledgeEntry[] | null>(null);
  const [form, setForm] = useState({ group: "Product", title: "", body: "" });
  const loadCtrl = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loadCtrl.current?.abort();
    const ctrl = new AbortController();
    loadCtrl.current = ctrl;
    try {
      const data = await api.knowledge(ctrl.signal);
      if (!ctrl.signal.aborted) setEntries(data);
    } catch (err) {
      if (!isAbortError(err)) reportError("Could not load knowledge", err);
    }
  }, [reportError]);

  useEffect(() => {
    void load();
    return () => loadCtrl.current?.abort();
  }, [load]);

  return (
    <div className="mx-auto max-w-[964px] p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1>Knowledge</h1>
      <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
        Product and engineering context read before each session. Record demo accounts by reference
        name only — never store real passwords here.
      </p>
      <div className="mb-4 grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
        {(["Product", "Engineering"] as const).map((g) => (
          <div
            className="flex w-full min-w-0 flex-row items-start gap-3 rounded-card border border-border bg-surface px-4 py-[14px] text-left hover:bg-panel"
            key={g}
          >
            <span
              className={`grid size-7 flex-[0_0_28px] place-items-center rounded-md border-0 bg-transparent ${
                g === "Engineering" ? "text-amber" : "text-green"
              }`}
            >
              <BookOpen size={16} strokeWidth={1.5} />
            </span>
            <span className="flex min-w-0 flex-col gap-[2px] [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap [&_span]:text-[12.5px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.35]">
              <strong>{g}</strong>
              <span>{(entries ?? []).filter((e) => e.group === g).length} entries</span>
            </span>
          </div>
        ))}
      </div>
      <form
        className="mb-5 flex max-w-[672px] flex-col gap-3 rounded-card border border-border bg-surface px-[18px] py-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = await run("Could not add the entry", () =>
            api.addKnowledge(form.group, form.title, form.body),
          );
          if (!result.ok) return;
          setForm({ group: "Product", title: "", body: "" });
          await load();
        }}
      >
        <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
          <label className="flex flex-col gap-[5px] text-[13px] font-medium">
            Title
            <input
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-[5px] text-[13px] font-medium">
            Group
            <select
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
              value={form.group}
              onChange={(e) => setForm({ ...form, group: e.target.value })}
            >
              <option>Product</option>
              <option>Engineering</option>
            </select>
          </label>
        </div>
        <label className="flex flex-col gap-[5px] text-[13px] font-medium">
          Note
          <textarea
            className="w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            rows={3}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </label>
        <button
          className="inline-flex h-9 items-center justify-center gap-[7px] self-start rounded-md bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
          type="submit"
        >
          Add entry
        </button>
      </form>
      {(entries ?? []).map((e) => (
        <div
          className="mb-3 rounded-card border border-border bg-surface px-[18px] py-4 [&_p]:mb-[6px] [&_p]:text-[13px] [&_p:last-child]:mb-0"
          key={e.id}
        >
          <span className="text-[12.5px] leading-[1.45] text-text-2">{e.group}</span>
          <h3>{e.title}</h3>
          <p>{e.body}</p>
        </div>
      ))}
    </div>
  );
}
