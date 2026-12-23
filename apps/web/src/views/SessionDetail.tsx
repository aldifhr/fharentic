import {
  ArrowDown,
  ArrowRight,
  Check,
  Download,
  Globe,
  Loader2,
  Menu,
  PanelRight,
  Pause,
  Plus,
  Search,
} from "lucide-react";
import { useRef, useState } from "react";
import { api } from "../api";
import {
  Composer,
  type Go,
  SeverityPill,
  StatusIcon,
  StepRow,
  TabList,
  type ToolStep,
} from "../components/shared";
import { useErrors } from "../errors";
import { useSession } from "../hooks";
import { duration, reportStats, timeAgo } from "../lib";
import {
  AgentDetail,
  DetailTabChip,
  FindingDetail,
  type LinkedTestCase,
  linkedFindings,
  type RunSession,
  TestCaseDetail,
  TestCaseStatusIcon,
} from "./PaneDetails";

type MetaField = "charter" | "notes" | "script";
type PaneTab = "agents" | "testcases" | "findings" | "details";
type DetailTab =
  { kind: "agent" } | { kind: "testcase"; id: string } | { kind: "finding"; id: string };

export function SessionDetail({
  id,
  go,
  refresh,
  onMenu,
}: {
  id: string;
  go: Go;
  refresh: () => Promise<void>;
  onMenu?: () => void;
}) {
  const { run } = useErrors();
  const { session, load } = useSession(id);
  const [followUp, setFollowUp] = useState("");
  const [tab, setTab] = useState<PaneTab>("agents");
  const [detail, setDetail] = useState<DetailTab | null>(null);
  const [paneExpanded, setPaneExpanded] = useState(false);
  const [tcFilter, setTcFilter] = useState<string>("all");
  const [paneOpen, setPaneOpen] = useState(true);
  const [query, setQuery] = useState("");
  const transcriptRef = useRef<HTMLElement | null>(null);
  // Local edits only; null = show the server value (so polling/refresh updates
  // are reflected until the user actually types, and again after a save).
  const [edits, setEdits] = useState<Record<MetaField, string | null>>({
    charter: null,
    notes: null,
    script: null,
  });
  const [showFindingForm, setShowFindingForm] = useState(false);
  const [nf, setNf] = useState({
    title: "",
    severity: "medium",
    area: "",
    repro: "",
    expected: "",
    actual: "",
    evidence: "",
  });

  if (!session)
    return (
      <div className="page">
        <div className="center-spinner">
          <Loader2 className="spin" />
        </div>
      </div>
    );
  const done = session.steps.filter((s) => s.status === "done").length;
  const passed = session.testCases.filter((t) => t.status === "pass").length;
  const stats = reportStats(session);
  const steps = session.steps as ToolStep[];
  const q = query.trim().toLowerCase();
  const testCases = session.testCases as LinkedTestCase[];
  const visibleTestCases = testCases.filter(
    (t) => t.title.toLowerCase().includes(q) && (tcFilter === "all" || t.status === tcFilter),
  );
  const visibleFindings = session.findings.filter((f) => f.title.toLowerCase().includes(q));
  const detailTestCase =
    detail?.kind === "testcase" ? testCases.find((t) => t.id === detail.id) : undefined;
  const detailFinding =
    detail?.kind === "finding" ? session.findings.find((f) => f.id === detail.id) : undefined;
  const tcIndex = detailTestCase ? testCases.indexOf(detailTestCase) : 0;
  const findingIndex = detailFinding ? session.findings.indexOf(detailFinding) : 0;

  const sendFollowUp = async () => {
    if (!followUp.trim()) return;
    const result = await run("Could not send the follow-up", () =>
      api.message(id, followUp.trim()),
    );
    if (!result.ok) return;
    setFollowUp("");
    await load();
    void refresh();
  };

  // Save only the field that was edited, and only if it actually changed —
  // never overwrite the other fields with possibly stale local copies.
  const saveMetaField = async (field: MetaField) => {
    const value = edits[field];
    if (value === null || value === session[field]) {
      if (value !== null) setEdits((prev) => ({ ...prev, [field]: null }));
      return;
    }
    const result = await run("Could not save", () => api.saveMeta(id, { [field]: value }));
    if (!result.ok) return; // keep the edit visible so nothing typed is lost
    setEdits((prev) => (prev[field] === value ? { ...prev, [field]: null } : prev));
    await load();
  };

  const metaField = (field: MetaField) => ({
    value: edits[field] ?? session[field],
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) =>
      setEdits((prev) => ({ ...prev, [field]: e.target.value })),
    onBlur: () => void saveMetaField(field),
  });

  return (
    <div className="detail-shell">
      <header className="detail-header">
        {onMenu && (
          <button
            type="button"
            className="icon-btn detail-menu-btn"
            aria-label="Open sidebar"
            onClick={onMenu}
          >
            <Menu size={17} strokeWidth={1.5} />
          </button>
        )}
        <StatusIcon status={session.status} />
        <span className="detail-header-title">{session.title}</span>
        <span className="platform-chip">
          <Globe size={13} strokeWidth={1.5} /> {session.platform}
        </span>
        <span className="spacer" />
        <button type="button" className="btn-outline-sm" onClick={() => go("report", id)}>
          Export report
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label={paneOpen ? "Hide panel" : "Show panel"}
          aria-pressed={paneOpen}
          onClick={() => setPaneOpen(!paneOpen)}
        >
          <PanelRight size={16} strokeWidth={1.5} />
        </button>
      </header>

      <div
        className={`detail-grid ${paneOpen ? "" : "pane-closed"} ${paneExpanded && paneOpen ? "pane-expanded" : ""}`}
      >
        <section className="detail-center" aria-label="Session timeline" ref={transcriptRef}>
          <p className="sim-line">
            {(session as RunSession).runMode === "real"
              ? "Real browser run — recording, console, and network evidence in the panel."
              : "Simulated run (v1) — no real browser yet. Steps below are the planned tooling actions."}
          </p>
          <div className="bubble-user">{session.prompt || session.charter}</div>

          <section className="steps" aria-label={`Steps ${done} of ${steps.length} done`}>
            {steps.map((s) => (
              <StepRow key={s.id} step={s} />
            ))}
          </section>

          {session.messages
            .filter(
              (m) =>
                !(m.role === "agent" && m.text === session.summary) &&
                !(m.role === "user" && m.text === session.prompt),
            )
            .map((m) =>
              m.role === "user" ? (
                <div className="bubble-user" key={m.id}>
                  {m.text}
                </div>
              ) : (
                <p className="agent-prose" key={m.id}>
                  {m.text}
                </p>
              ),
            )}

          {session.status === "completed" ? (
            <div className="card completed-card">
              <h3>Completed report</h3>
              <p className="clamp-2">{session.summary}</p>
              <div className="row-gap">
                <button type="button" className="btn-outline-sm" onClick={() => go("report", id)}>
                  Open report <ArrowRight size={13} />
                </button>
                <a className="btn-outline-sm" href={api.reportUrl(id)}>
                  <Download size={13} /> Export
                </a>
              </div>
            </div>
          ) : (
            <p className="agent-prose muted">
              {session.status === "running"
                ? `Running — ${done}/${steps.length} steps done.`
                : "Run failed. Send a follow-up to run the remaining steps again."}
            </p>
          )}

          <div className="transcript-foot">
            <div className="scroll-end-row">
              <button
                type="button"
                className="scroll-end-btn"
                onClick={() =>
                  transcriptRef.current?.scrollTo({
                    top: transcriptRef.current.scrollHeight,
                    behavior: "smooth",
                  })
                }
              >
                <ArrowDown size={13} strokeWidth={1.5} /> Scroll to end
              </button>
            </div>
            <Composer
              variant="followup"
              value={followUp}
              setValue={setFollowUp}
              onSend={() => void sendFollowUp()}
              placeholder="Follow up: re-check an area, dig into a finding…"
            />
          </div>
        </section>

        {paneOpen && (
          <aside className="detail-right" aria-label="Report panel">
            <div className="pane-tabbar">
              <TabList
                label="Panel"
                className="pane-tabs"
                tabClassName="pane-tab"
                value={detail ? "" : tab}
                onChange={(t) => {
                  setTab(t as PaneTab);
                  setDetail(null);
                }}
                tabs={[
                  { id: "agents", label: "Agents", count: 1 },
                  { id: "testcases", label: "Test cases", count: session.testCases.length },
                  { id: "findings", label: "Findings", count: session.findings.length },
                  { id: "details", label: "Details" },
                ]}
              />
              {detail && (
                <DetailTabChip
                  label={
                    detail.kind === "agent"
                      ? "Agent"
                      : detail.kind === "testcase"
                        ? "Test case"
                        : "Finding"
                  }
                  onClose={() => setDetail(null)}
                />
              )}
              <span className="spacer" />
              <button
                type="button"
                className="icon-btn"
                aria-label={paneExpanded ? "Shrink panel" : "Expand panel"}
                aria-pressed={paneExpanded}
                onClick={() => setPaneExpanded(!paneExpanded)}
              >
                <Plus size={15} strokeWidth={1.5} className={paneExpanded ? "rot45" : ""} />
              </button>
            </div>
            {detail?.kind === "agent" ? (
              <AgentDetail session={session} steps={steps} index={0} total={1} />
            ) : detailTestCase ? (
              <TestCaseDetail
                session={session}
                steps={steps}
                testCase={detailTestCase}
                findings={session.findings}
                index={tcIndex}
                total={testCases.length}
                onPrev={
                  tcIndex > 0
                    ? () => setDetail({ kind: "testcase", id: testCases[tcIndex - 1].id })
                    : undefined
                }
                onNext={
                  tcIndex < testCases.length - 1
                    ? () => setDetail({ kind: "testcase", id: testCases[tcIndex + 1].id })
                    : undefined
                }
                onOpenFinding={(fid) => setDetail({ kind: "finding", id: fid })}
              />
            ) : detailFinding ? (
              <FindingDetail
                session={session}
                steps={steps}
                finding={detailFinding}
                index={findingIndex}
                total={session.findings.length}
                onPrev={
                  findingIndex > 0
                    ? () =>
                        setDetail({ kind: "finding", id: session.findings[findingIndex - 1].id })
                    : undefined
                }
                onNext={
                  findingIndex < session.findings.length - 1
                    ? () =>
                        setDetail({ kind: "finding", id: session.findings[findingIndex + 1].id })
                    : undefined
                }
                onReload={async () => {
                  await load();
                  void refresh();
                }}
                onStatusChange={async (status) => {
                  const result = await run("Could not update finding", () =>
                    api.setFindingStatus(detailFinding.id, status),
                  );
                  if (result.ok) {
                    await load();
                    void refresh();
                  }
                }}
              />
            ) : (
              <div className="pane-body">
                <div className="search-input pane-search">
                  <Search size={15} strokeWidth={1.5} />
                  <input
                    placeholder="Search…"
                    value={query}
                    aria-label="Search panel"
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </div>

                {tab === "agents" && (
                  <>
                    <button
                      type="button"
                      className="card agent-card"
                      onClick={() => setDetail({ kind: "agent" })}
                    >
                      <span className="agent-card-head">
                        {session.status === "completed" ? (
                          <span className="agent-status finished">
                            <Check size={13} strokeWidth={2.5} /> Finished
                          </span>
                        ) : session.status === "running" ? (
                          <span className="agent-status running">
                            <Loader2 size={13} className="spin" /> Running
                          </span>
                        ) : (
                          <span className="agent-status idle">
                            <Pause size={13} strokeWidth={1.5} /> Idle
                          </span>
                        )}
                        <strong>{session.title}</strong>
                        <span className="meta">{duration(session.durationSec)}</span>
                      </span>
                      <span className="clamp-2 agent-card-summary">
                        {session.summary ||
                          `${done}/${steps.length} steps · ${passed}/${session.testCases.length} tests passed · simulated run (v1)`}
                      </span>
                    </button>
                    <div className="stat-row">
                      <div className="stat">
                        <strong>{stats.findings}</strong>
                        <span>findings</span>
                      </div>
                      <div className="stat">
                        <strong>
                          {passed}/{session.testCases.length}
                        </strong>
                        <span>tests passed</span>
                      </div>
                      <div className="stat">
                        <strong>{duration(session.durationSec)}</strong>
                        <span>duration</span>
                      </div>
                    </div>
                    {session.findings.map((f) => (
                      <div className="mini-finding" key={f.id}>
                        <SeverityPill severity={f.severity} />
                        <span>{f.title}</span>
                      </div>
                    ))}
                  </>
                )}

                {tab === "testcases" && (
                  <>
                    {/* biome-ignore lint/a11y/useSemanticElements: fieldset default styles would break the chip row layout */}
                    <div className="chip-row" role="group" aria-label="Filter test cases">
                      {[
                        { id: "all", label: "All" },
                        { id: "pass", label: "Passed" },
                        { id: "fail", label: "Failed" },
                        { id: "blocked", label: "Blocked" },
                      ].map((c) => (
                        <button
                          type="button"
                          key={c.id}
                          aria-pressed={tcFilter === c.id}
                          className={`filter-chip ${tcFilter === c.id ? "selected" : ""}`}
                          onClick={() => setTcFilter(c.id)}
                        >
                          {c.label}{" "}
                          <span className="seg-count">
                            {c.id === "all"
                              ? testCases.length
                              : testCases.filter((t) => t.status === c.id).length}
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="card tc-list">
                      {visibleTestCases.length === 0 && (
                        <p className="meta pane-empty">No test cases match.</p>
                      )}
                      {visibleTestCases.map((tc) => {
                        const linked = linkedFindings(tc, session.findings);
                        return (
                          <div className="tc-list-row" key={tc.id}>
                            <TestCaseStatusIcon status={tc.status} />
                            <span className="tc-list-main">
                              <button
                                type="button"
                                className="tc-list-title"
                                onClick={() => setDetail({ kind: "testcase", id: tc.id })}
                              >
                                {tc.title}
                              </button>
                              {tc.note && <span className="clamp-2 tc-list-desc">{tc.note}</span>}
                              {tc.status === "fail" && linked[0] && (
                                <button
                                  type="button"
                                  className="tc-finding-link"
                                  onClick={() => setDetail({ kind: "finding", id: linked[0].id })}
                                >
                                  Finding: {linked[0].title}
                                </button>
                              )}
                            </span>
                            {/* biome-ignore lint/a11y/useSemanticElements: fieldset default styles would break the inline row layout */}
                            <span
                              className="tc-actions"
                              role="group"
                              aria-label={`Mark ${tc.title}`}
                            >
                              {(["pass", "fail", "blocked", "untested"] as const).map((st) => (
                                <button
                                  type="button"
                                  key={st}
                                  aria-pressed={tc.status === st}
                                  className={`tc-btn ${tc.status === st ? `on tc-${st}` : ""}`}
                                  onClick={async () => {
                                    const result = await run("Could not update the test case", () =>
                                      api.setTestCase(id, tc.id, st),
                                    );
                                    if (result.ok) await load();
                                  }}
                                >
                                  {st}
                                </button>
                              ))}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {tab === "findings" && (
                  <>
                    <div className="row-gap pane-actions">
                      <button
                        type="button"
                        className="btn-outline-sm"
                        onClick={() => setShowFindingForm(!showFindingForm)}
                      >
                        <Plus size={13} /> Add finding
                      </button>
                    </div>
                    {showFindingForm && (
                      <form
                        className="card form-card"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          const result = await run("Could not save the finding", () =>
                            api.addFinding(id, nf),
                          );
                          if (!result.ok) return;
                          setNf({
                            title: "",
                            severity: "medium",
                            area: "",
                            repro: "",
                            expected: "",
                            actual: "",
                            evidence: "",
                          });
                          setShowFindingForm(false);
                          await load();
                          void refresh();
                        }}
                      >
                        <label>
                          Title
                          <input
                            required
                            value={nf.title}
                            onChange={(e) => setNf({ ...nf, title: e.target.value })}
                          />
                        </label>
                        <div className="form-2">
                          <label>
                            Severity
                            <select
                              value={nf.severity}
                              onChange={(e) => setNf({ ...nf, severity: e.target.value })}
                            >
                              {["critical", "high", "medium", "low"].map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                          </label>
                          <label>
                            Area
                            <input
                              value={nf.area}
                              onChange={(e) => setNf({ ...nf, area: e.target.value })}
                            />
                          </label>
                        </div>
                        <label>
                          Steps to reproduce
                          <textarea
                            rows={3}
                            value={nf.repro}
                            onChange={(e) => setNf({ ...nf, repro: e.target.value })}
                          />
                        </label>
                        <div className="form-2">
                          <label>
                            Expected
                            <input
                              value={nf.expected}
                              onChange={(e) => setNf({ ...nf, expected: e.target.value })}
                            />
                          </label>
                          <label>
                            Actual
                            <input
                              value={nf.actual}
                              onChange={(e) => setNf({ ...nf, actual: e.target.value })}
                            />
                          </label>
                        </div>
                        <label>
                          Evidence (link or note)
                          <input
                            value={nf.evidence}
                            onChange={(e) => setNf({ ...nf, evidence: e.target.value })}
                          />
                        </label>
                        <button className="btn-primary" type="submit">
                          Save finding
                        </button>
                      </form>
                    )}
                    {visibleFindings.length === 0 ? (
                      <p className="meta">
                        No findings{session.status === "running" ? " yet — run in progress." : "."}
                      </p>
                    ) : (
                      visibleFindings.map((f) => (
                        <button
                          type="button"
                          key={f.id}
                          className="card finding-row"
                          onClick={() => setDetail({ kind: "finding", id: f.id })}
                        >
                          <SeverityPill severity={f.severity} />
                          <span className="finding-row-title">{f.title}</span>
                          <span className="meta">
                            {f.area} · {f.status}
                          </span>
                        </button>
                      ))
                    )}
                  </>
                )}

                {tab === "details" && (
                  <>
                    <label className="field">
                      Charter
                      <textarea rows={3} aria-label="Charter" {...metaField("charter")} />
                    </label>
                    <label className="field">
                      Session notes
                      <textarea
                        rows={5}
                        placeholder="Manual observations, charter notes…"
                        {...metaField("notes")}
                      />
                    </label>
                    <label className="field">
                      Playwright script (automation-ready)
                      <textarea
                        rows={7}
                        className="mono"
                        placeholder={
                          "// Paste or draft a Playwright test.\n// v1 does not execute it yet — the runner comes next."
                        }
                        {...metaField("script")}
                      />
                    </label>
                    <p className="meta">
                      Provider: {session.providerName} · Model: {session.model}
                      <br />
                      Created {timeAgo(session.createdAt)} · {session.platform} · simulated run (v1)
                    </p>
                  </>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
