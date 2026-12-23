import type { Provider } from "@fharentic/shared/types";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Composer, type Go, PLATFORMS, SUGGESTIONS, TabList } from "../components/shared";
import { isAbortError, useErrors } from "../errors";

/** Icon tint per suggestion position, matching the previous nth-child colour rules. */
const SUGGEST_ICON_COLORS = ["text-green", "text-amber", "text-[#4a6fa5]", "text-[#8a5aa0]"];

export function NewSession({ go, refresh }: { go: Go; refresh: () => Promise<void> }) {
  const { run, reportError } = useErrors();
  const [platform, setPlatform] = useState<string>("Web");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerId, setProviderId] = useState<string>("");
  const [model, setModel] = useState<string>("");
  const [models, setModels] = useState<string[]>([]);

  useEffect(() => {
    const ctrl = new AbortController();
    api
      .providers(ctrl.signal)
      .then((r) => {
        if (ctrl.signal.aborted) return;
        setProviders(r.providers);
        setProviderId(r.activeProviderId);
        setModel(r.providers.find((p) => p.id === r.activeProviderId)?.model ?? "");
      })
      .catch((err) => {
        if (!isAbortError(err)) reportError("Could not load providers", err);
      });
    return () => ctrl.abort();
  }, [reportError]);

  const pickProvider = (id: string) => {
    setProviderId(id);
    setModel(providers.find((p) => p.id === id)?.model ?? "");
  };

  // Model list for the selected provider (empty means: keep free text).
  useEffect(() => {
    if (!providerId) {
      setModels([]);
      return;
    }
    const ctrl = new AbortController();
    api
      .providerModels(providerId, ctrl.signal)
      .then((r) => {
        if (!ctrl.signal.aborted) setModels(r.models);
      })
      .catch((err) => {
        if (!isAbortError(err)) setModels([]);
      });
    return () => ctrl.abort();
  }, [providerId]);

  const send = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    const result = await run("Could not start the session", () =>
      api.createSession(
        prompt.trim(),
        platform,
        "Explore",
        providerId || undefined,
        model.trim() || undefined,
      ),
    );
    setBusy(false);
    if (!result.ok) return;
    await refresh();
    go("session", result.value.id);
  };

  return (
    <div className="mx-auto max-w-[839px] px-8 pt-14 pb-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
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
          <span className="flex items-center gap-1.5">
            <select
              className="max-w-[160px] rounded-full border border-border bg-panel px-2.5 py-1 text-[12.5px] font-medium leading-[1.5] text-text [font-family:inherit] max-[760px]:max-w-[120px]"
              aria-label="Provider"
              value={providerId}
              onChange={(e) => pickProvider(e.target.value)}
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <ModelPicker models={models} value={model} onChange={setModel} />
          </span>
        }
        placeholder="e.g. Explore the checkout flow: discount voucher, payment, receipt, refund…"
      />
      <p className="mt-2 text-[12.5px] text-text-3">
        Ctrl+Enter to start. Write a test charter in plain language. Include an http(s) URL to run
        it in a real browser; without one the run is simulated and labelled as such. Edit the
        charter, notes, and Playwright script inside the session.
      </p>
      <h2>Start from a suggestion</h2>
      <div className="mb-4 grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
        {SUGGESTIONS.map(({ icon: Icon, title, desc, prompt: p }, i) => (
          <button
            type="button"
            className="flex w-full min-w-0 flex-row items-start gap-3 rounded-card border border-border bg-surface px-4 py-3.5 text-left hover:bg-panel"
            key={title}
            onClick={() => setPrompt(p)}
          >
            <span
              className={`grid size-7 flex-[0_0_28px] place-items-center rounded-md ${SUGGEST_ICON_COLORS[i] ?? "text-green"}`}
            >
              <Icon size={16} strokeWidth={1.5} />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5 [&_span]:overflow-hidden [&_span]:text-ellipsis [&_span]:whitespace-nowrap [&_span]:text-[12.5px] [&_span]:leading-[1.4] [&_span]:text-text-2 [&_strong]:text-sm [&_strong]:font-semibold [&_strong]:leading-[1.35]">
              <strong>{title}</strong>
              <span>{desc}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Model picker for the composer: a styled popover with search, a check on the
 * active model, and a free-text option when the provider lists nothing.
 */
function ModelPicker({
  models,
  value,
  onChange,
}: {
  models: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const q = query.trim();
  const filtered = models.filter((m) => m.toLowerCase().includes(q.toLowerCase()));
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery("");
  };

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        aria-label="Model"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 max-w-[190px] items-center gap-1.5 rounded-full border border-border bg-panel px-2.5 text-[12.5px] font-medium text-text hover:bg-hover"
      >
        <span className="truncate">{value || "Default model"}</span>
        <ChevronDown
          size={13}
          strokeWidth={1.5}
          className={`flex-none transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>
      {open && (
        <div className="absolute top-[calc(100%+6px)] left-0 z-30 w-[270px] overflow-hidden rounded-card border border-border bg-surface shadow-[0_12px_32px_rgba(28,28,26,0.16)]">
          <div className="border-b border-border p-2">
            <input
              ref={searchRef}
              className="h-8 w-full rounded-sm border border-border bg-panel px-2 text-[13px] text-text placeholder:text-text-3 focus:border-border-strong focus:outline-none"
              placeholder="Search models…"
              aria-label="Search models"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setOpen(false);
                else if (e.key === "Enter" && filtered[0]) choose(filtered[0]);
              }}
            />
          </div>
          <div role="listbox" aria-label="Models" className="max-h-[260px] overflow-y-auto p-1">
            {filtered.map((m) => (
              <div key={m}>
                <button
                  type="button"
                  role="option"
                  aria-selected={m === value}
                  onClick={() => choose(m)}
                  className={`flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12.5px] text-text hover:bg-hover ${m === value ? "bg-hover font-semibold" : ""}`}
                >
                  <span className="min-w-0 flex-1 truncate">{m}</span>
                  {m === value && <Check size={13} strokeWidth={1.5} className="flex-none" />}
                </button>
              </div>
            ))}
            {q && !models.includes(q) && (
              <div>
                <button
                  type="button"
                  onClick={() => choose(q)}
                  className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12.5px] text-text-2 hover:bg-hover"
                >
                  Use “{q}”
                </button>
              </div>
            )}
            {!filtered.length && !q && (
              <div className="px-2 py-2 text-[12.5px] text-text-3">No models listed.</div>
            )}
          </div>
          {value && (
            <button
              type="button"
              className="w-full border-t border-border px-3 py-2 text-left text-[12px] text-text-2 hover:bg-hover"
              onClick={() => choose("")}
            >
              Use provider default
            </button>
          )}
        </div>
      )}
    </div>
  );
}
