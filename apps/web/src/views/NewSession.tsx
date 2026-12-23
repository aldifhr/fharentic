import type { Provider } from "@fharentic/shared/types";
import { useEffect, useState } from "react";
import { api } from "../api";
import { Composer, type Go, PLATFORMS, SUGGESTIONS, TabList } from "../components/shared";
import { isAbortError, useErrors } from "../errors";

export function NewSession({ go, refresh }: { go: Go; refresh: () => Promise<void> }) {
  const { run, reportError } = useErrors();
  const [platform, setPlatform] = useState<string>("Web");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerId, setProviderId] = useState<string>("");

  useEffect(() => {
    const ctrl = new AbortController();
    api
      .providers(ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setProviders(r.providers);
        setProviderId(r.activeProviderId);
      })
      .catch((err) => {
        if (!isAbortError(err)) reportError("Could not load providers", err);
      });
    return () => ctrl.abort();
  }, [reportError]);

  const send = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    const result = await run("Could not start the session", () =>
      api.createSession(prompt.trim(), platform, "Explore", providerId || undefined),
    );
    setBusy(false);
    if (!result.ok) return;
    await refresh();
    go("session", result.value.id);
  };

  return (
    <div className="page narrow">
      <TabList
        label="Platform"
        value={platform}
        onChange={setPlatform}
        tabs={PLATFORMS.map(({ name, icon: Icon }) => ({
          id: name,
          label: (
            <>
              <Icon size={14} strokeWidth={1.5} /> {name}
            </>
          ),
        }))}
      />
      <Composer
        value={prompt}
        setValue={setPrompt}
        onSend={() => void send()}
        busy={busy}
        pill={
          <select
            className="provider-pill"
            aria-label="Provider and model"
            value={providerId}
            onChange={(e) => setProviderId(e.target.value)}
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.model ? ` · ${p.model}` : ""}
              </option>
            ))}
          </select>
        }
        placeholder="e.g. Explore the checkout flow: discount voucher, payment, receipt, refund…"
      />
      <p className="hint">
        Ctrl+Enter to start. Write a test charter in plain language — in v1 the run itself is
        simulated and labelled as such. Edit the charter, notes, and Playwright script inside the
        session.
      </p>
      <h2>Start from a suggestion</h2>
      <div className="suggest-grid">
        {SUGGESTIONS.map(({ icon: Icon, title, desc, prompt: p }) => (
          <button type="button" className="card suggest" key={title} onClick={() => setPrompt(p)}>
            <span className="icon-tile">
              <Icon size={16} strokeWidth={1.5} />
            </span>
            <span className="suggest-text">
              <strong>{title}</strong>
              <span>{desc}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
