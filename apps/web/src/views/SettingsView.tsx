import type { Provider, Settings } from "@fharentic/shared/types";
import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import { isAbortError, useErrors } from "../errors";
import { useSyncedForm } from "../hooks";

export function SettingsView({
  settings,
  onSaved,
}: {
  settings: Settings;
  onSaved: (s: Settings) => void;
}) {
  const { run } = useErrors();
  // Syncs with server changes while untouched; never clobbers active typing.
  const { form, setForm } = useSyncedForm(settings);
  const [saved, setSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (savedTimer.current) clearTimeout(savedTimer.current);
    },
    [],
  );

  return (
    <div className="page settings-page">
      <h1>Profile</h1>
      <p className="lede">Your name and workspace, shown in the sidebar and on reports.</p>
      <form
        className="card form-card"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = await run("Could not save settings", () => api.saveSettings(form));
          if (!result.ok) return;
          onSaved(result.value);
          setSaved(true);
          if (savedTimer.current) clearTimeout(savedTimer.current);
          savedTimer.current = setTimeout(() => setSaved(false), 2000);
        }}
      >
        <label>
          Name
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label>
          Email
          <input
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          Workspace
          <input
            value={form.workspace}
            onChange={(e) => setForm({ ...form, workspace: e.target.value })}
          />
        </label>
        <label>
          Role
          <input value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} />
        </label>
        <button className="btn-primary" type="submit">
          {saved ? "Saved ✓" : "Save"}
        </button>
      </form>
      <ProvidersSection />
    </div>
  );
}

function ProvidersSection() {
  const { run, reportError } = useErrors();
  const [providers, setProviders] = useState<Provider[]>([]);
  const [activeId, setActiveId] = useState("");
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: "", baseUrl: "", model: "", apiKey: "" });
  const loadCtrl = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loadCtrl.current?.abort();
    const ctrl = new AbortController();
    loadCtrl.current = ctrl;
    try {
      const r = await api.providers(ctrl.signal);
      if (ctrl.signal.aborted) return;
      setProviders(r.providers);
      setActiveId(r.activeProviderId);
    } catch (err) {
      if (!isAbortError(err)) reportError("Could not load providers", err);
    }
  }, [reportError]);

  useEffect(() => {
    void load();
    return () => loadCtrl.current?.abort();
  }, [load]);

  const statusOf = (p: Provider) => {
    if (p.kind === "simulated") return "Ready — built-in, honest simulation";
    if (p.kind === "cli")
      return p.installed
        ? `CLI "${p.command}" found — execution wiring next`
        : p.installed === false
          ? `CLI "${p.command}" not found on this machine`
          : "Checking CLI…";
    return p.apiKeySet
      ? "Custom OpenAI-compatible · key saved (masked)"
      : "Custom · no API key yet";
  };

  return (
    <section aria-label="LLM providers" id="providers">
      <h2>LLM providers</h2>
      <p className="lede">
        Swap the brain: a custom OpenAI-compatible endpoint, or a local CLI (OpenCode, Codex,
        Claude). API keys stay on this machine in <code>data/</code>, are never sent back to the
        browser in full, and never enter the repo.
      </p>
      <div className="card list-card">
        {providers.map((p) => (
          <div className="list-row provider-row" key={p.id}>
            <div className="list-main">
              <strong>
                {p.name}
                {activeId === p.id && <span className="seed-tag">active</span>}
              </strong>
              <span>{statusOf(p)}</span>
              <span className="meta mono">
                {p.kind === "custom" ? `${p.baseUrl} · ${p.model}` : p.model || p.command}
                {p.kind === "custom" && (p.apiKeySet ? " · key ••••••••" : " · no key")}
              </span>
              {testResult[p.id] && <span className="test-result">{testResult[p.id]}</span>}
            </div>
            <div className="row-gap">
              <button
                type="button"
                className="btn-ghost"
                onClick={async () => {
                  setTestResult((prev) => ({ ...prev, [p.id]: "Testing…" }));
                  const result = await run("Provider test failed", () => api.testProvider(p.id));
                  if (result.ok) {
                    const r = result.value;
                    setTestResult((prev) => ({
                      ...prev,
                      [p.id]: `${r.ok ? "✓" : "✗"} ${r.detail}`,
                    }));
                    await load();
                  } else {
                    setTestResult((prev) => ({ ...prev, [p.id]: "✗ test request failed" }));
                  }
                }}
              >
                Test connection
              </button>
              {activeId !== p.id && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={async () => {
                    const result = await run("Could not switch provider", () =>
                      api.setActiveProvider(p.id),
                    );
                    if (result.ok) await load();
                  }}
                >
                  Make active
                </button>
              )}
              {!p.builtin && (
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete ${p.name}`}
                  onClick={async () => {
                    const result = await run("Could not delete the provider", () =>
                      api.deleteProvider(p.id),
                    );
                    if (result.ok) await load();
                  }}
                >
                  <Trash2 size={15} strokeWidth={1.5} />
                </button>
              )}
            </div>
            {(p.kind === "custom" || p.kind === "cli") && (
              <ProviderEdit key={p.id} p={p} reload={load} />
            )}
          </div>
        ))}
      </div>

      <form
        className="card form-card"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = await run("Could not add the provider", () => api.addProvider(form));
          if (!result.ok) return;
          setForm({ name: "", baseUrl: "", model: "", apiKey: "" });
          await load();
        }}
      >
        <h3>Add custom provider</h3>
        <label>
          Name
          <input
            required
            value={form.name}
            placeholder="e.g. 9Router local"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          Model
          <input
            required
            value={form.model}
            placeholder="e.g. gpt-4o-mini"
            onChange={(e) => setForm({ ...form, model: e.target.value })}
          />
        </label>
        <label>
          Base URL (OpenAI-compatible)
          <input
            required
            value={form.baseUrl}
            placeholder="https://api.openai.com/v1"
            onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
          />
        </label>
        <label>
          API key
          <input
            type="password"
            value={form.apiKey}
            autoComplete="off"
            placeholder="Stored server-side only"
            onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
          />
        </label>
        <button className="btn-primary" type="submit">
          Add provider
        </button>
      </form>
    </section>
  );
}

export function ProviderEdit({ p, reload }: { p: Provider; reload: () => Promise<void> }) {
  const { run } = useErrors();
  const [open, setOpen] = useState(false);
  // Server snapshot for this provider; useSyncedForm adopts server changes
  // while untouched and preserves in-progress typing otherwise. Keyed by
  // provider id at the call site, so switching entity resets the form.
  const serverForm = useMemo(
    () => ({ model: p.model, baseUrl: p.baseUrl, command: p.command }),
    [p.model, p.baseUrl, p.command],
  );
  const { form, setForm, reset } = useSyncedForm(serverForm);
  const [apiKey, setApiKey] = useState("");

  if (!open)
    return (
      <button
        type="button"
        className="btn-ghost"
        onClick={() => {
          reset();
          setApiKey("");
          setOpen(true);
        }}
      >
        Edit
      </button>
    );
  return (
    <form
      className="provider-edit"
      onSubmit={async (e) => {
        e.preventDefault();
        const result = await run("Could not save the provider", () =>
          api.updateProvider(p.id, {
            model: form.model,
            baseUrl: form.baseUrl,
            command: form.command,
            ...(apiKey ? { apiKey } : {}),
          }),
        );
        if (!result.ok) return;
        setApiKey("");
        setOpen(false);
        await reload();
      }}
    >
      <label>
        Model
        <input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
      </label>
      {p.kind === "custom" && (
        <>
          <label>
            Base URL
            <input
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            />
          </label>
          <label>
            New API key
            <input
              type="password"
              value={apiKey}
              autoComplete="off"
              placeholder={p.apiKeySet ? "•••••••• (leave blank to keep)" : "Paste key"}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </label>
        </>
      )}
      {p.kind === "cli" && (
        <label>
          CLI command
          <input
            value={form.command}
            onChange={(e) => setForm({ ...form, command: e.target.value })}
          />
        </label>
      )}
      <div className="row-gap">
        <button className="btn-primary" type="submit">
          Save
        </button>
        <button className="btn-ghost" type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
