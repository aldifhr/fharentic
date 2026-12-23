import type { Rule } from "@fharentic/shared/types";
import { Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { SkeletonCards } from "../components/shared";
import { isAbortError, useErrors } from "../errors";

export function RulesView() {
  const { run, reportError } = useErrors();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState({ name: "", group: "General", description: "" });
  const loadCtrl = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loadCtrl.current?.abort();
    const ctrl = new AbortController();
    loadCtrl.current = ctrl;
    try {
      const data = await api.rules(ctrl.signal);
      if (!ctrl.signal.aborted) setRules(data);
    } catch (err) {
      if (!isAbortError(err)) reportError("Could not load rules", err);
    }
  }, [reportError]);

  useEffect(() => {
    void load();
    return () => loadCtrl.current?.abort();
  }, [load]);

  const visible = (rules ?? []).filter((r) =>
    (r.name + r.group + r.description).toLowerCase().includes(query.toLowerCase()),
  );
  const groups = [...new Set(visible.map((r) => r.group))];
  return (
    <div className="mx-auto max-w-[964px] p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1>Rules</h1>
      <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
        Guardrails for every session: business rules, safety limits, evidence standards.
      </p>
      <div className="mb-4 flex h-[38px] items-center gap-[9px] rounded-md border border-border bg-surface px-3 text-text-2">
        <Search size={15} strokeWidth={1.5} />
        <input
          className="min-w-0 flex-1 border-0 bg-transparent [font:inherit] focus:outline-none"
          placeholder="Search rules…"
          value={query}
          aria-label="Search rules"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <form
        className="mb-5 flex max-w-[672px] flex-col gap-3 rounded-card border border-border bg-surface px-[18px] py-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = await run("Could not add the rule", () =>
            api.addRule(form.name, form.group, form.description),
          );
          if (!result.ok) return;
          setForm({ name: "", group: "General", description: "" });
          await load();
        }}
      >
        <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
          <label className="flex flex-col gap-[5px] text-[13px] font-medium">
            Rule
            <input
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
              required
              value={form.name}
              placeholder="e.g. One voucher per order"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-[5px] text-[13px] font-medium">
            Group
            <input
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
              value={form.group}
              onChange={(e) => setForm({ ...form, group: e.target.value })}
            />
          </label>
        </div>
        <label className="flex flex-col gap-[5px] text-[13px] font-medium">
          Description
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </label>
        <button
          className="inline-flex h-9 items-center justify-center gap-[7px] self-start rounded-md bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
          type="submit"
        >
          Add rule
        </button>
      </form>
      {rules === null ? (
        <SkeletonCards n={2} />
      ) : (
        groups.map((g) => (
          <div key={g}>
            <h2>{g}</h2>
            <div className="mb-4 rounded-card border border-border bg-surface px-[18px] py-[2px]">
              {visible
                .filter((r) => r.group === g)
                .map((r) => (
                  <div
                    className="flex min-h-[56px] flex-wrap items-center gap-[14px] border-b border-border py-[11px] last:border-b-0"
                    key={r.id}
                  >
                    <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
                      <strong>{r.name}</strong>
                      {r.description && <span>{r.description}</span>}
                    </div>
                    <button
                      type="button"
                      className={`flex h-[22px] w-[38px] rounded-full border p-[2px] ${
                        r.enabled ? "justify-end border-lime bg-lime" : "border-border bg-hover"
                      }`}
                      role="switch"
                      aria-checked={r.enabled}
                      aria-label={`Enable ${r.name}`}
                      onClick={async () => {
                        const result = await run("Could not update the rule", () =>
                          api.toggleRule(r.id, !r.enabled),
                        );
                        if (result.ok) await load();
                      }}
                    >
                      <span className="size-4 rounded-full bg-surface transition-transform duration-150" />
                    </button>
                    <button
                      type="button"
                      className="grid size-8 place-items-center rounded-md text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-[0.45] disabled:hover:bg-transparent disabled:hover:text-text-2"
                      aria-label={`Delete ${r.name}`}
                      onClick={async () => {
                        const result = await run("Could not delete the rule", () =>
                          api.deleteRule(r.id),
                        );
                        if (result.ok) await load();
                      }}
                    >
                      <Trash2 size={15} strokeWidth={1.5} />
                    </button>
                  </div>
                ))}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
