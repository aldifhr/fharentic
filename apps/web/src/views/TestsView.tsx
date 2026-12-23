import { Copy, Download, GitPullRequest, ListChecks, Play } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { EmptyState, SkeletonCards } from "../components/shared";
import { useErrors } from "../errors";
import type { PrPlan, PrRunResult, SelectionResult, TestRun } from "../features";
import { useRemote } from "../hooks";
import { duration, timeAgo } from "../lib";

const PILL =
  "inline-flex items-center rounded-md px-[7px] py-px text-[11.5px] leading-normal font-semibold align-[1px] whitespace-nowrap";
const TC_PILL: Record<string, string> = {
  pass: "bg-lime-tint text-green",
  fail: "bg-red-tint text-[#b3261e]",
  blocked: "bg-amber-tint text-amber",
  untested: "bg-paper text-text-2",
};
const tcTone = (status: string) =>
  status === "passed"
    ? "pass"
    : status === "failed"
      ? "fail"
      : status === "blocked"
        ? "blocked"
        : "untested";

/**
 * Saved YAML tests: select + run, quarantine toggle, last run with JUnit/JSON
 * export, diff-based test selection (dry-run), and PR testing against a
 * preview URL with a copy-paste Markdown summary (never posted automatically).
 */
export function TestsView() {
  const { run } = useErrors();
  const {
    data: suite,
    failed,
    reload,
  } = useRemote("Could not load saved tests", (signal) => api.tests(signal));
  const tests = suite?.tests ?? null;
  const { data: runs, reload: reloadRuns } = useRemote("Could not load test runs", (signal) =>
    api.testRuns(signal),
  );
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<TestRun | null>(null);
  const [target, setTarget] = useState("");

  const selectedIds = (tests ?? []).filter((t) => selected[t.id]).map((t) => t.id);
  const shownRun = lastRun ?? runs?.[0] ?? null;

  const runSelected = async () => {
    const ids = selectedIds.length > 0 ? selectedIds : (tests ?? []).map((t) => t.id);
    if (ids.length === 0 || running) return;
    setRunning(true);
    const result = await run("Could not run the selected tests", () => api.runTests(ids, target));
    setRunning(false);
    if (!result.ok) return;
    if (result.value) setLastRun(result.value);
    await reloadRuns();
  };

  return (
    <div className="px-8 py-8 max-w-[964px] mx-auto max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
      <div className="flex items-center justify-between gap-4 [&>h1]:mb-2">
        <h1>Tests</h1>
        <label className="flex flex-col gap-[5px] font-medium text-[13px] ml-auto w-[240px]">
          Target (optional)
          <input
            className="[font-family:inherit] [font-size:inherit] [line-height:inherit] font-normal border border-border rounded-md px-[11px] py-2 bg-surface text-text h-[38px] min-w-0"
            value={target}
            placeholder="environment / target name"
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-sm font-semibold rounded-md justify-center no-underline hover:bg-lime-hover"
          disabled={running || !tests || tests.length === 0}
          onClick={() => void runSelected()}
        >
          <Play size={15} />{" "}
          {running
            ? "Running…"
            : selectedIds.length > 0
              ? `Run ${selectedIds.length} selected`
              : "Run all"}
        </button>
      </div>
      <p className="text-text-2 max-w-[600px] mb-5 leading-[1.55]">
        Saved YAML tests from the repo. Quarantined tests stay listed but do not block later runs.
      </p>

      {tests === null && !failed ? (
        <SkeletonCards />
      ) : tests === null || tests.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title={failed ? "Saved tests not available yet" : "No saved tests yet"}
          desc={
            failed
              ? "GET /api/tests did not answer, so saved YAML tests cannot be listed."
              : "YAML tests saved in the repo will appear here with their labels."
          }
        />
      ) : (
        <div className="bg-surface border border-border rounded-card px-[18px] py-0.5 mb-4">
          {tests.map((t) => (
            <div
              className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0"
              key={t.id}
            >
              <label className="grid place-items-center p-1">
                <input
                  type="checkbox"
                  aria-label={`Select test ${t.name}`}
                  checked={Boolean(selected[t.id])}
                  onChange={(e) => setSelected({ ...selected, [t.id]: e.target.checked })}
                />
              </label>
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <strong>
                  {t.name}
                  {t.quarantined && (
                    <span className="text-[11px] font-semibold text-text-2 bg-paper border border-border rounded-md px-1.5 ml-2 align-[2px]">
                      quarantined
                    </span>
                  )}
                </strong>
                <span className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                  {t.path || t.id}
                </span>
                {t.description && <span>{t.description}</span>}
                {t.url && (
                  <span className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                    {t.url}
                  </span>
                )}
                {t.error && <span className="text-red">{t.error}</span>}
                {t.labels.length > 0 && (
                  <span className="flex flex-wrap gap-1.5 mt-1">
                    {t.labels.map((label) => (
                      <span
                        className="text-[11px] font-semibold text-text-2 bg-paper border border-border rounded-full px-2 py-px"
                        key={label}
                      >
                        {label}
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <button
                type="button"
                className={`w-[38px] h-[22px] rounded-full border p-0.5 flex ${t.quarantined ? "bg-lime border-lime justify-end" : "bg-hover border-border"}`}
                role="switch"
                aria-checked={t.quarantined}
                aria-label={`Quarantine ${t.name}`}
                title={t.quarantined ? "Quarantined — click to release" : "Quarantine this test"}
                onClick={async () => {
                  const result = await run("Could not update quarantine", () =>
                    api.setTestQuarantine(t.id, !t.quarantined),
                  );
                  if (result.ok) await reload();
                }}
              >
                <span className="w-4 h-4 rounded-full bg-surface transition-transform duration-150" />
              </button>
            </div>
          ))}
        </div>
      )}

      {suite && suite.errors.length > 0 && (
        <div
          className="bg-surface border border-border rounded-card px-[18px] py-0.5 mb-4"
          role="alert"
          aria-label="Suite errors"
        >
          {suite.errors.map((e) => (
            <div
              className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0"
              key={`${e.path}:${e.error}`}
            >
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <strong className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                  {e.path}
                </strong>
                <span className="text-red">{e.error}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {suite && suite.modules.length > 0 && (
        <section aria-label="Reusable modules">
          <h2>Modules</h2>
          <div className="bg-surface border border-border rounded-card px-[18px] py-0.5 mb-4">
            {suite.modules.map((m) => (
              <div
                className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0"
                key={m.id || m.path}
              >
                <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                  <strong>{m.id}</strong>
                  <span className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                    {m.path}
                  </span>
                  {m.description && <span>{m.description}</span>}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {shownRun && (
        <section aria-label="Last test run">
          <h2>Last run</h2>
          <div className="bg-surface border border-border rounded-card px-[18px] py-0.5 mb-4">
            <div className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0">
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <strong>
                  {shownRun.passed} passed · {shownRun.failed} failed · {shownRun.blocked} blocked
                </strong>
                <span>
                  {shownRun.status}
                  {shownRun.startedAt ? ` · ${timeAgo(shownRun.startedAt)}` : ""}
                  {shownRun.durationSec !== undefined
                    ? ` · ${duration(Math.round(shownRun.durationSec))}`
                    : ""}
                </span>
              </div>
              <div className="flex gap-2 items-center flex-wrap">
                <a
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 text-[13.5px] border border-border rounded-md bg-surface font-medium no-underline text-text justify-center hover:bg-paper"
                  href={api.testRunJunitUrl(shownRun.id)}
                >
                  <Download size={14} /> JUnit
                </a>
                <a
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 text-[13.5px] border border-border rounded-md bg-surface font-medium no-underline text-text justify-center hover:bg-paper"
                  href={api.testRunJsonUrl(shownRun.id)}
                >
                  <Download size={14} /> JSON
                </a>
              </div>
            </div>
            {shownRun.results.map((r) => (
              <div
                className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0"
                key={r.id || r.name}
              >
                <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                  <strong>{r.name || r.id}</strong>
                  <span>
                    {r.status}
                    {r.durationSec !== undefined ? ` · ${duration(Math.round(r.durationSec))}` : ""}
                  </span>
                  {r.error && <span className="text-red">{r.error}</span>}
                </div>
                <span className={`${PILL} ${TC_PILL[tcTone(r.status)]}`}>{r.status}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <SelectionPanel
        onSelect={(ids) => setSelected(Object.fromEntries(ids.map((id) => [id, true])))}
      />
      <PrPanel />
    </div>
  );
}

function SelectionPanel({ onSelect }: { onSelect: (ids: string[]) => void }) {
  const { run } = useErrors();
  const [repoPath, setRepoPath] = useState("");
  const [diffText, setDiffText] = useState("");
  const [result, setResult] = useState<SelectionResult | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    // Dry-run only: asks which tests a diff touches; runs nothing.
    const res = await run("Test selection failed", () => api.testSelection(repoPath, diffText));
    setBusy(false);
    if (res.ok) setResult(res.value);
  };

  return (
    <section aria-label="Test selection">
      <h2>Test selection</h2>
      <p className="text-text-2 max-w-[600px] mb-5 leading-[1.55]">
        Map a local git diff to the saved tests it touches. This is a dry run — nothing executes
        until you press Run.
      </p>
      <form
        className="bg-surface border border-border rounded-card flex flex-col gap-3 mb-5 max-w-[672px] px-[18px] py-4 [&_label]:flex [&_label]:flex-col [&_label]:gap-[5px] [&_label]:font-medium [&_label]:text-[13px] [&_input]:border [&_input]:border-border [&_input]:rounded-md [&_input]:px-[11px] [&_input]:py-2 [&_input]:bg-surface [&_input]:text-text [&_input]:w-full [&_input]:min-w-0 [&_input]:h-[38px] [&_textarea]:border [&_textarea]:border-border [&_textarea]:rounded-md [&_textarea]:px-[11px] [&_textarea]:py-2 [&_textarea]:bg-surface [&_textarea]:text-text [&_textarea]:w-full [&_textarea]:min-w-0 [&_input::placeholder]:text-text-3"
        onSubmit={(e) => void submit(e)}
      >
        <label>
          Repo path
          <input
            className="[font:inherit]"
            value={repoPath}
            placeholder="/path/to/repo"
            onChange={(e) => setRepoPath(e.target.value)}
          />
        </label>
        <label>
          Diff (paste `git diff` output, optional when the repo path is set)
          <textarea
            rows={5}
            className="[font:inherit]"
            value={diffText}
            placeholder="diff --git a/src/checkout.ts b/src/checkout.ts…"
            onChange={(e) => setDiffText(e.target.value)}
          />
        </label>
        <button
          className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-sm font-semibold rounded-md justify-center no-underline hover:bg-lime-hover self-start"
          type="submit"
          disabled={busy}
        >
          {busy ? "Selecting…" : "Select tests (dry run)"}
        </button>
      </form>
      {result && (
        <div
          className="bg-surface border border-border rounded-card px-[18px] py-0.5 mb-4"
          role="status"
          aria-label="Selection result"
        >
          <div className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0">
            <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
              <strong>
                {result.fallbackFull
                  ? "Fallback: run the full suite"
                  : `${result.selected.length} test${result.selected.length === 1 ? "" : "s"} selected`}
              </strong>
              {result.note && <span>{result.note}</span>}
              {result.fallbackFull && (
                <span>The diff could not be mapped confidently, so nothing is skipped.</span>
              )}
              {result.changedFiles.length > 0 && (
                <span className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                  Changed: {result.changedFiles.join(", ")}
                </span>
              )}
              {result.skipped.length > 0 && (
                <span className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                  Skipped: {result.skipped.join(", ")}
                </span>
              )}
            </div>
            {result.selected.length > 0 && (
              <button
                type="button"
                className="inline-flex items-center gap-1.5 h-9 px-3.5 text-[13.5px] border border-border rounded-md bg-surface font-medium no-underline text-text justify-center hover:bg-paper"
                onClick={() => onSelect(result.selected.map((s) => s.id))}
              >
                Select these above
              </button>
            )}
          </div>
          {result.selected.map((s) => (
            <div
              className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0"
              key={s.id}
            >
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <strong className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                  {s.id}
                </strong>
                {s.reason && <span>{s.reason}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function PrPanel() {
  const { run } = useErrors();
  const [prUrl, setPrUrl] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [plan, setPlan] = useState<PrPlan | null>(null);
  const [result, setResult] = useState<PrRunResult | null>(null);
  const [busy, setBusy] = useState<"plan" | "run" | null>(null);
  const [copied, setCopied] = useState(false);

  const makePlan = async () => {
    if (!prUrl.trim() || !previewUrl.trim() || busy) return;
    setBusy("plan");
    const res = await run("Could not plan PR checks", () =>
      api.prPlan(prUrl.trim(), previewUrl.trim()),
    );
    setBusy(null);
    if (res.ok) setPlan(res.value);
  };

  const runChecks = async () => {
    if (!prUrl.trim() || !previewUrl.trim() || busy) return;
    setBusy("run");
    const res = await run("PR test run failed", () => api.prRun(prUrl.trim(), previewUrl.trim()));
    setBusy(null);
    if (res.ok) setResult(res.value);
  };

  return (
    <section aria-label="PR testing">
      <h2>
        <GitPullRequest size={18} strokeWidth={1.5} /> PR testing
      </h2>
      <p className="text-text-2 max-w-[600px] mb-5 leading-[1.55]">
        Plan checks from a PR link, run them against the preview URL, and copy the Markdown summary.
        Nothing is posted to the PR automatically.
      </p>
      <div className="bg-surface border border-border rounded-card flex flex-col gap-3 mb-5 max-w-[672px] px-[18px] py-4 [&_label]:flex [&_label]:flex-col [&_label]:gap-[5px] [&_label]:font-medium [&_label]:text-[13px] [&_input]:border [&_input]:border-border [&_input]:rounded-md [&_input]:px-[11px] [&_input]:py-2 [&_input]:bg-surface [&_input]:text-text [&_input]:w-full [&_input]:min-w-0 [&_input]:h-[38px] [&_input::placeholder]:text-text-3">
        <label>
          PR URL
          <input
            className="[font:inherit]"
            value={prUrl}
            placeholder="https://github.com/owner/repo/pull/123"
            onChange={(e) => setPrUrl(e.target.value)}
          />
        </label>
        <label>
          Preview URL
          <input
            className="[font:inherit]"
            value={previewUrl}
            placeholder="https://preview.example.com"
            onChange={(e) => setPreviewUrl(e.target.value)}
          />
        </label>
        <div className="flex gap-2 items-center flex-wrap">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 h-9 px-3.5 text-[13.5px] border border-border rounded-md bg-surface font-medium no-underline text-text justify-center hover:bg-paper"
            disabled={busy !== null || !prUrl.trim() || !previewUrl.trim()}
            onClick={() => void makePlan()}
          >
            {busy === "plan" ? "Planning…" : "Plan checks"}
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-[7px] h-9 px-4 bg-lime text-black text-sm font-semibold rounded-md justify-center no-underline hover:bg-lime-hover"
            disabled={busy !== null || !prUrl.trim() || !previewUrl.trim()}
            onClick={() => void runChecks()}
          >
            {busy === "run" ? "Running…" : "Run on preview"}
          </button>
        </div>
      </div>

      {plan && (
        <div
          className="bg-surface border border-border rounded-card px-[18px] py-0.5 mb-4"
          role="status"
          aria-label="PR check plan"
        >
          <div className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0">
            <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
              <strong>Planned checks ({plan.checks.length})</strong>
              {plan.note && <span>{plan.note}</span>}
            </div>
          </div>
          {plan.checks.map((check) => (
            <div
              className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0"
              key={check.title}
            >
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <strong>{check.title}</strong>
                {check.steps.map((step) => (
                  <span key={step}>· {step}</span>
                ))}
              </div>
            </div>
          ))}
          {plan.changedFiles.length > 0 && (
            <div className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0">
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <strong>Changed files ({plan.changedFiles.length})</strong>
                <span className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                  {plan.changedFiles.join(", ")}
                </span>
              </div>
            </div>
          )}
          {plan.diffAvailable === false && (
            <div className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0">
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <span>PR diff unavailable (private repo or rate limit) — checks are generic.</span>
              </div>
            </div>
          )}
          {plan.selectedTests.map((t) => (
            <div
              className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0"
              key={t.id}
            >
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <strong className="font-[ui-monospace,SFMono-Regular,Menlo,monospace] text-[12.5px]">
                  {t.id}
                </strong>
                {t.reason && <span>{t.reason}</span>}
              </div>
              <span className="text-[11px] font-semibold text-text-2 bg-paper border border-border rounded-full px-2 py-px">
                selected test
              </span>
            </div>
          ))}
          {plan.checks.length === 0 && (
            <div className="flex items-center gap-3.5 min-h-14 py-[11px] border-b border-border flex-wrap last:border-b-0">
              <div className="flex-1 min-w-[220px] max-[760px]:min-w-[180px] flex flex-col gap-px [&_strong]:text-sm [&_strong]:leading-[1.4] [&_strong]:font-semibold [&_span]:text-text-2 [&_span]:text-[13px] [&_span]:leading-[1.4]">
                <span>No checks were planned for this PR.</span>
              </div>
            </div>
          )}
        </div>
      )}

      {result && (
        <div
          className="bg-surface border border-border rounded-card flex flex-col gap-3 mb-5 max-w-[672px] px-[18px] py-4"
          role="status"
          aria-label="PR run summary"
        >
          <div className="flex items-center justify-between gap-4 [&>h1]:mb-2">
            <strong>
              {result.passed + result.failed + result.blocked > 0
                ? `${result.passed} passed · ${result.failed} failed · ${result.blocked} blocked`
                : "Session started on the preview — results land in the session report"}
              {result.sessionId ? ` · session ${result.sessionId}` : ""}
            </strong>
            <button
              type="button"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 text-[13.5px] border border-border rounded-md bg-surface font-medium no-underline text-text justify-center hover:bg-paper"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(result.summary);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1600);
                } catch {
                  setCopied(false);
                }
              }}
            >
              <Copy size={14} /> {copied ? "Copied" : "Copy Markdown summary"}
            </button>
          </div>
          <pre className="bg-paper border border-border rounded-md px-3.5 py-3 overflow-x-auto whitespace-pre-wrap [word-break:break-word] text-[12.5px] leading-[1.55]">
            {result.summary}
          </pre>
          <p className="text-text-2 text-[12.5px] leading-[1.45]">
            Copy-paste only — Fharentic does not post to the PR.
          </p>
        </div>
      )}
    </section>
  );
}
