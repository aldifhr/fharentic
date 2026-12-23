import { Copy, Download, GitPullRequest, ListChecks, Play } from "lucide-react";
import { useState } from "react";
import { api } from "../api";
import { EmptyState, SkeletonCards } from "../components/shared";
import { useErrors } from "../errors";
import type { PrPlan, PrRunResult, SelectionResult, TestRun } from "../features";
import { useRemote } from "../hooks";
import { duration, timeAgo } from "../lib";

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
    <div className="page">
      <div className="page-head">
        <h1>Tests</h1>
        <label className="target-input">
          Target (optional)
          <input
            value={target}
            placeholder="environment / target name"
            onChange={(e) => setTarget(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn-primary"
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
      <p className="lede">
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
        <div className="card list-card">
          {tests.map((t) => (
            <div className="list-row" key={t.id}>
              <label className="test-select">
                <input
                  type="checkbox"
                  aria-label={`Select test ${t.name}`}
                  checked={Boolean(selected[t.id])}
                  onChange={(e) => setSelected({ ...selected, [t.id]: e.target.checked })}
                />
              </label>
              <div className="list-main">
                <strong>
                  {t.name}
                  {t.quarantined && <span className="seed-tag">quarantined</span>}
                </strong>
                <span className="mono">{t.path || t.id}</span>
                {t.description && <span>{t.description}</span>}
                {t.url && <span className="mono">{t.url}</span>}
                {t.error && <span className="red">{t.error}</span>}
                {t.labels.length > 0 && (
                  <span className="label-row">
                    {t.labels.map((label) => (
                      <span className="label-pill" key={label}>
                        {label}
                      </span>
                    ))}
                  </span>
                )}
              </div>
              <button
                type="button"
                className={`switch ${t.quarantined ? "on" : ""}`}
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
                <span />
              </button>
            </div>
          ))}
        </div>
      )}

      {suite && suite.errors.length > 0 && (
        <div className="card list-card" role="alert" aria-label="Suite errors">
          {suite.errors.map((e) => (
            <div className="list-row" key={`${e.path}:${e.error}`}>
              <div className="list-main">
                <strong className="mono">{e.path}</strong>
                <span className="red">{e.error}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      {suite && suite.modules.length > 0 && (
        <section aria-label="Reusable modules">
          <h2>Modules</h2>
          <div className="card list-card">
            {suite.modules.map((m) => (
              <div className="list-row" key={m.id || m.path}>
                <div className="list-main">
                  <strong>{m.id}</strong>
                  <span className="mono">{m.path}</span>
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
          <div className="card list-card">
            <div className="list-row">
              <div className="list-main">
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
              <div className="row-gap">
                <a className="btn-ghost" href={api.testRunJunitUrl(shownRun.id)}>
                  <Download size={14} /> JUnit
                </a>
                <a className="btn-ghost" href={api.testRunJsonUrl(shownRun.id)}>
                  <Download size={14} /> JSON
                </a>
              </div>
            </div>
            {shownRun.results.map((r) => (
              <div className="list-row" key={r.id || r.name}>
                <div className="list-main">
                  <strong>{r.name || r.id}</strong>
                  <span>
                    {r.status}
                    {r.durationSec !== undefined ? ` · ${duration(Math.round(r.durationSec))}` : ""}
                  </span>
                  {r.error && <span className="red">{r.error}</span>}
                </div>
                <span
                  className={`pill pill-tc-${r.status === "passed" ? "pass" : r.status === "failed" ? "fail" : r.status === "blocked" ? "blocked" : "untested"}`}
                >
                  {r.status}
                </span>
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
      <p className="lede">
        Map a local git diff to the saved tests it touches. This is a dry run — nothing executes
        until you press Run.
      </p>
      <form className="card form-card" onSubmit={(e) => void submit(e)}>
        <label>
          Repo path
          <input
            value={repoPath}
            placeholder="/path/to/repo"
            onChange={(e) => setRepoPath(e.target.value)}
          />
        </label>
        <label>
          Diff (paste `git diff` output, optional when the repo path is set)
          <textarea
            rows={5}
            className="mono"
            value={diffText}
            placeholder="diff --git a/src/checkout.ts b/src/checkout.ts…"
            onChange={(e) => setDiffText(e.target.value)}
          />
        </label>
        <button className="btn-primary" type="submit" disabled={busy}>
          {busy ? "Selecting…" : "Select tests (dry run)"}
        </button>
      </form>
      {result && (
        <div className="card list-card" role="status" aria-label="Selection result">
          <div className="list-row">
            <div className="list-main">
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
                <span className="mono">Changed: {result.changedFiles.join(", ")}</span>
              )}
              {result.skipped.length > 0 && (
                <span className="mono">Skipped: {result.skipped.join(", ")}</span>
              )}
            </div>
            {result.selected.length > 0 && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => onSelect(result.selected.map((s) => s.id))}
              >
                Select these above
              </button>
            )}
          </div>
          {result.selected.map((s) => (
            <div className="list-row" key={s.id}>
              <div className="list-main">
                <strong className="mono">{s.id}</strong>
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
      <p className="lede">
        Plan checks from a PR link, run them against the preview URL, and copy the Markdown summary.
        Nothing is posted to the PR automatically.
      </p>
      <div className="card form-card">
        <label>
          PR URL
          <input
            value={prUrl}
            placeholder="https://github.com/owner/repo/pull/123"
            onChange={(e) => setPrUrl(e.target.value)}
          />
        </label>
        <label>
          Preview URL
          <input
            value={previewUrl}
            placeholder="https://preview.example.com"
            onChange={(e) => setPreviewUrl(e.target.value)}
          />
        </label>
        <div className="row-gap">
          <button
            type="button"
            className="btn-ghost"
            disabled={busy !== null || !prUrl.trim() || !previewUrl.trim()}
            onClick={() => void makePlan()}
          >
            {busy === "plan" ? "Planning…" : "Plan checks"}
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={busy !== null || !prUrl.trim() || !previewUrl.trim()}
            onClick={() => void runChecks()}
          >
            {busy === "run" ? "Running…" : "Run on preview"}
          </button>
        </div>
      </div>

      {plan && (
        <div className="card list-card" role="status" aria-label="PR check plan">
          <div className="list-row">
            <div className="list-main">
              <strong>Planned checks ({plan.checks.length})</strong>
              {plan.note && <span>{plan.note}</span>}
            </div>
          </div>
          {plan.checks.map((check) => (
            <div className="list-row" key={check.title}>
              <div className="list-main">
                <strong>{check.title}</strong>
                {check.steps.map((step) => (
                  <span key={step}>· {step}</span>
                ))}
              </div>
            </div>
          ))}
          {plan.changedFiles.length > 0 && (
            <div className="list-row">
              <div className="list-main">
                <strong>Changed files ({plan.changedFiles.length})</strong>
                <span className="mono">{plan.changedFiles.join(", ")}</span>
              </div>
            </div>
          )}
          {plan.diffAvailable === false && (
            <div className="list-row">
              <div className="list-main">
                <span>PR diff unavailable (private repo or rate limit) — checks are generic.</span>
              </div>
            </div>
          )}
          {plan.selectedTests.map((t) => (
            <div className="list-row" key={t.id}>
              <div className="list-main">
                <strong className="mono">{t.id}</strong>
                {t.reason && <span>{t.reason}</span>}
              </div>
              <span className="label-pill">selected test</span>
            </div>
          ))}
          {plan.checks.length === 0 && (
            <div className="list-row">
              <div className="list-main">
                <span>No checks were planned for this PR.</span>
              </div>
            </div>
          )}
        </div>
      )}

      {result && (
        <div className="card form-card" role="status" aria-label="PR run summary">
          <div className="page-head">
            <strong>
              {result.passed + result.failed + result.blocked > 0
                ? `${result.passed} passed · ${result.failed} failed · ${result.blocked} blocked`
                : "Session started on the preview — results land in the session report"}
              {result.sessionId ? ` · session ${result.sessionId}` : ""}
            </strong>
            <button
              type="button"
              className="btn-ghost"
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
          <pre className="summary-md">{result.summary}</pre>
          <p className="meta">Copy-paste only — Fharentic does not post to the PR.</p>
        </div>
      )}
    </section>
  );
}
