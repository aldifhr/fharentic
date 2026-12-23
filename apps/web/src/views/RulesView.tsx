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
    <div className="page">
      <h1>Rules</h1>
      <p className="lede">
        Guardrails for every session: business rules, safety limits, evidence standards.
      </p>
      <div className="search-input">
        <Search size={15} strokeWidth={1.5} />
        <input
          placeholder="Search rules…"
          value={query}
          aria-label="Search rules"
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <form
        className="card form-card"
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
        <div className="form-2">
          <label>
            Rule
            <input
              required
              value={form.name}
              placeholder="e.g. One voucher per order"
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </label>
          <label>
            Group
            <input
              value={form.group}
              onChange={(e) => setForm({ ...form, group: e.target.value })}
            />
          </label>
        </div>
        <label>
          Description
          <input
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </label>
        <button className="btn-primary" type="submit">
          Add rule
        </button>
      </form>
      {rules === null ? (
        <SkeletonCards n={2} />
      ) : (
        groups.map((g) => (
          <div key={g}>
            <h2>{g}</h2>
            <div className="card list-card">
              {visible
                .filter((r) => r.group === g)
                .map((r) => (
                  <div className="list-row" key={r.id}>
                    <div className="list-main">
                      <strong>{r.name}</strong>
                      {r.description && <span>{r.description}</span>}
                    </div>
                    <button
                      type="button"
                      className={`switch ${r.enabled ? "on" : ""}`}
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
                      <span />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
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
