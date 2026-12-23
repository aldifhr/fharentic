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
    <div className="page">
      <h1>Knowledge</h1>
      <p className="lede">
        Product and engineering context read before each session. Record demo accounts by reference
        name only — never store real passwords here.
      </p>
      <div className="suggest-grid">
        {(["Product", "Engineering"] as const).map((g) => (
          <div className="card suggest" key={g}>
            <span className="icon-tile">
              <BookOpen size={16} strokeWidth={1.5} />
            </span>
            <span className="suggest-text">
              <strong>{g}</strong>
              <span>{(entries ?? []).filter((e) => e.group === g).length} entries</span>
            </span>
          </div>
        ))}
      </div>
      <form
        className="card form-card"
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
        <div className="form-2">
          <label>
            Title
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
          </label>
          <label>
            Group
            <select
              value={form.group}
              onChange={(e) => setForm({ ...form, group: e.target.value })}
            >
              <option>Product</option>
              <option>Engineering</option>
            </select>
          </label>
        </div>
        <label>
          Note
          <textarea
            rows={3}
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </label>
        <button className="btn-primary" type="submit">
          Add entry
        </button>
      </form>
      {(entries ?? []).map((e) => (
        <div className="card rail-card" key={e.id}>
          <span className="meta">{e.group}</span>
          <h3>{e.title}</h3>
          <p>{e.body}</p>
        </div>
      ))}
    </div>
  );
}
