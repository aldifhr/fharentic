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
    <div className="mx-0 max-w-[834px] p-8 pt-10 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <h1 className="text-[24px] max-[760px]:text-[22px]">Profile</h1>
      <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
        Your name and workspace, shown in the sidebar and on reports.
      </p>
      <form
        className="mb-5 flex max-w-none flex-col gap-0 rounded-card border border-border bg-surface px-[18px] pb-4 pt-[6px]"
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
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          Name
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          Email
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          Workspace
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            value={form.workspace}
            onChange={(e) => setForm({ ...form, workspace: e.target.value })}
          />
          <span className="mt-2 text-[12.5px] text-text-3">
            Active workspace. An existing name switches to it; a new name renames this one.
          </span>
        </label>
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          Role
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
          />
        </label>
        <button
          className="mt-[14px] inline-flex h-9 items-center justify-center gap-[7px] self-start rounded-md bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
          type="submit"
        >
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
      <p className="mb-5 max-w-[600px] leading-[1.55] text-text-2">
        Swap the brain: a custom OpenAI-compatible endpoint, or a local CLI (OpenCode, Codex,
        Claude). API keys stay on this machine in <code>data/</code>, are never sent back to the
        browser in full, and never enter the repo.
      </p>
      <div className="mb-4 rounded-card border border-border bg-surface px-[18px] py-[2px]">
        {providers.map((p) => (
          <div
            className="flex min-h-[56px] flex-wrap items-center gap-[14px] border-b border-border py-[11px] last:border-b-0"
            key={p.id}
          >
            <div className="flex min-w-[220px] flex-1 flex-col gap-px max-[760px]:min-w-[180px] [&_span]:text-[13px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.4]">
              <strong>
                {p.name}
                {activeId === p.id && (
                  <span className="ml-2 rounded-md border border-border bg-paper px-[6px] text-[11px] font-semibold text-text-2 [vertical-align:2px]">
                    active
                  </span>
                )}
              </strong>
              <span>{statusOf(p)}</span>
              <span className="font-mono text-[12.5px] leading-[1.45] text-text-2">
                {p.kind === "custom" ? `${p.baseUrl} · ${p.model}` : p.model || p.command}
                {p.kind === "custom" && (p.apiKeySet ? " · key ••••••••" : " · no key")}
              </span>
              {testResult[p.id] && (
                <span className="text-[12.5px] font-medium text-green">{testResult[p.id]}</span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="inline-flex h-9 items-center justify-center gap-[6px] rounded-md border border-border bg-surface px-[14px] text-[13.5px] font-medium text-text no-underline hover:bg-paper"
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
                  className="inline-flex h-9 items-center justify-center gap-[6px] rounded-md border border-border bg-surface px-[14px] text-[13.5px] font-medium text-text no-underline hover:bg-paper"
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
                  className="grid size-8 place-items-center rounded-md text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-[0.45] disabled:hover:bg-transparent disabled:hover:text-text-2"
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
        className="mb-5 flex max-w-none flex-col gap-0 rounded-card border border-border bg-surface px-[18px] pb-4 pt-[6px]"
        onSubmit={async (e) => {
          e.preventDefault();
          const result = await run("Could not add the provider", () => api.addProvider(form));
          if (!result.ok) return;
          setForm({ name: "", baseUrl: "", model: "", apiKey: "" });
          await load();
        }}
      >
        <h3 className="pt-3">Add custom provider</h3>
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          Name
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            required
            value={form.name}
            placeholder="e.g. 9Router local"
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          Model
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            required
            value={form.model}
            placeholder="e.g. gpt-4o-mini"
            onChange={(e) => setForm({ ...form, model: e.target.value })}
          />
        </label>
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          Base URL (OpenAI-compatible)
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            required
            value={form.baseUrl}
            placeholder="https://api.openai.com/v1"
            onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
          />
        </label>
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 border-b border-border py-3 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          API key
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3"
            type="password"
            value={form.apiKey}
            autoComplete="off"
            placeholder="Stored server-side only"
            onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
          />
        </label>
        <button
          className="mt-[14px] inline-flex h-9 items-center justify-center gap-[7px] self-start rounded-md bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
          type="submit"
        >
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
        className="inline-flex h-9 items-center justify-center gap-[6px] rounded-md border border-border bg-surface px-[14px] text-[13.5px] font-medium text-text no-underline hover:bg-paper"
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
      className="flex basis-full flex-col gap-[10px] border-t border-border pt-3"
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
      <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
        Model
        <input
          className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit]"
          value={form.model}
          onChange={(e) => setForm({ ...form, model: e.target.value })}
        />
      </label>
      {p.kind === "custom" && (
        <>
          <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
            Base URL
            <input
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit]"
              value={form.baseUrl}
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            />
          </label>
          <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
            New API key
            <input
              className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit]"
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
        <label className="grid grid-cols-[minmax(0,1fr)_255px] items-center gap-4 text-sm font-medium max-[760px]:grid-cols-[minmax(0,1fr)] max-[760px]:gap-[6px]">
          CLI command
          <input
            className="h-[38px] w-full min-w-0 rounded-md border border-border bg-surface px-[11px] py-2 text-text [font:inherit]"
            value={form.command}
            onChange={(e) => setForm({ ...form, command: e.target.value })}
          />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="inline-flex h-9 items-center justify-center gap-[7px] rounded-md bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
          type="submit"
        >
          Save
        </button>
        <button
          className="inline-flex h-9 items-center justify-center gap-[6px] rounded-md border border-border bg-surface px-[14px] text-[13.5px] font-medium text-text no-underline hover:bg-paper"
          type="button"
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
