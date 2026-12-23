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
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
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

const PANE_MIN_WIDTH = 320;
const PANE_DEFAULT_WIDTH = 620;
const PANE_WIDTH_KEY = "fharentic.paneWidth";

const ICON_BTN =
  "grid size-8 place-items-center rounded-[6px] text-text-2 hover:bg-hover hover:text-text disabled:cursor-not-allowed disabled:opacity-[0.45] disabled:hover:bg-transparent disabled:hover:text-text-2";
const BTN_OUTLINE_SM =
  "inline-flex h-[29px] items-center gap-1.5 whitespace-nowrap rounded-[6px] border border-border bg-surface px-[11px] text-[13px] font-medium text-text no-underline hover:bg-paper";
const META = "text-[12.5px] leading-[1.45] text-text-2";
const FIELD_LABEL = "flex flex-col gap-[5px] text-[13px] font-medium";
const FIELD_CONTROL =
  "w-full min-w-0 rounded-[6px] border border-border bg-surface px-[11px] py-2 text-text [font:inherit] placeholder:text-text-3";
const TC_BTN_ON: Record<string, string> = {
  pass: "border-[#c4e59a] bg-lime-tint text-green",
  fail: "border-[#f0c4c2] bg-red-tint text-[#b3261e]",
  blocked: "border-[#ecd9b8] bg-amber-tint text-amber",
  untested: "border-border bg-hover text-text",
};

/** Keep the report pane usable and leave room for the session timeline. */
const clampPaneWidth = (width: number) => {
  const max = Math.max(PANE_MIN_WIDTH, window.innerWidth - 420);
  return Math.min(max, Math.max(PANE_MIN_WIDTH, Math.round(width)));
};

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
  const [paneWidth, setPaneWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem(PANE_WIDTH_KEY));
    return Number.isFinite(saved) && saved > 0
      ? clampPaneWidth(saved)
      : clampPaneWidth(PANE_DEFAULT_WIDTH);
  });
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

  useEffect(() => {
    window.localStorage.setItem(PANE_WIDTH_KEY, String(Math.round(paneWidth)));
  }, [paneWidth]);

  useEffect(() => {
    const onResize = () => setPaneWidth((w) => clampPaneWidth(w));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (!session)
    return (
      <div className="mx-auto max-w-[964px] p-8 max-[760px]:px-4 max-[760px]:pt-[22px] max-[760px]:pb-8">
        <div className="grid place-items-center p-[90px] text-text-2">
          <Loader2 className="animate-spin" />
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

  const deleteSession = async () => {
    if (!window.confirm(`Delete "${session?.title ?? "this session"}"? This cannot be undone.`))
      return;
    const result = await run("Could not delete the session", () => api.deleteSession(id));
    if (!result.ok) return;
    await refresh();
    go("sessions");
  };

  // Drag the divider between the timeline and the report pane. Pointer events
  // are tracked on the window so the drag keeps working outside the handle.
  const startPaneResize = (e: React.PointerEvent<HTMLHRElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = paneWidth;
    const onMove = (ev: PointerEvent) => {
      setPaneWidth(clampPaneWidth(startWidth + (startX - ev.clientX)));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.body.classList.remove("resizing-pane");
    };
    document.body.classList.add("resizing-pane");
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const resizePaneByKey = (e: React.KeyboardEvent<HTMLHRElement>) => {
    const step = e.shiftKey ? 64 : 24;
    if (e.key === "ArrowRight") setPaneWidth((w) => clampPaneWidth(w + step));
    else if (e.key === "ArrowLeft") setPaneWidth((w) => clampPaneWidth(w - step));
    else if (e.key === "Home") setPaneWidth(PANE_MIN_WIDTH);
    else if (e.key === "End") setPaneWidth(clampPaneWidth(window.innerWidth));
    else return;
    e.preventDefault();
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

  const paneGridClass =
    paneOpen && !paneExpanded
      ? "grid-cols-[minmax(0,1fr)_var(--pane-width,620px)]"
      : "grid-cols-1";

  return (
    <div className="flex h-screen flex-col max-[1100px]:h-auto">
      <header className="flex h-11 flex-none items-center gap-2.5 border-b border-border bg-panel px-4 max-[760px]:gap-2 max-[760px]:px-3">
        {onMenu && (
          <button
            type="button"
            className={`${ICON_BTN} hidden max-[760px]:grid`}
            aria-label="Open sidebar"
            onClick={onMenu}
          >
            <Menu size={17} strokeWidth={1.5} />
          </button>
        )}
        <StatusIcon status={session.status} />
        <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[15px] font-semibold tracking-[-0.01em]">
          {session.title}
        </span>
        <span className="inline-flex h-6 items-center gap-[5px] whitespace-nowrap rounded-[6px] border border-border bg-surface px-2 text-xs font-medium text-text-2 max-[760px]:hidden">
          <Globe size={13} strokeWidth={1.5} /> {session.platform}
        </span>
        <span className="flex-1" />
        <button type="button" className={BTN_OUTLINE_SM} onClick={() => go("report", id)}>
          Export report
        </button>
        <button
          type="button"
          className={ICON_BTN}
          aria-label="Delete session"
          title="Delete session"
          onClick={() => void deleteSession()}
        >
          <Trash2 size={16} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          className={ICON_BTN}
          aria-label={paneOpen ? "Hide panel" : "Show panel"}
          aria-pressed={paneOpen}
          onClick={() => setPaneOpen(!paneOpen)}
        >
          <PanelRight size={16} strokeWidth={1.5} />
        </button>
      </header>

      <div
        className={`relative grid min-h-0 flex-1 ${paneGridClass} max-[1100px]:grid-cols-1`}
        style={{ "--pane-width": `${Math.round(paneWidth)}px` } as React.CSSProperties}
      >
        <section
          className={`flex min-w-0 flex-col overflow-y-auto px-[55px] pt-6 pb-5 max-[1100px]:overflow-y-visible max-[1100px]:px-8 max-[760px]:px-4 max-[760px]:pt-5 max-[760px]:pb-4 ${paneOpen ? "" : "mx-auto w-[min(500px,100%)]"} ${paneExpanded && paneOpen ? "hidden" : ""}`}
          aria-label="Session timeline"
          ref={transcriptRef}
        >
          <p className="mb-4 text-xs text-text-3">
            {(session as RunSession).runMode === "real"
              ? "Real browser run — recording, console, and network evidence in the panel."
              : "Simulated run — no browser was launched. Steps below are the planned tooling actions."}
          </p>
          <div className="mb-[18px] max-w-[88%] self-end whitespace-pre-wrap rounded-xl bg-[#f0f0ea] px-3.5 py-2.5 text-sm leading-normal [overflow-wrap:anywhere]">
            {session.prompt || session.charter}
          </div>

          <section className="mt-1 mb-2 flex flex-col" aria-label={`Steps ${done} of ${steps.length} done`}>
            {steps.map((s) => (
              <StepRow
                key={s.id}
                step={s}
                screenshotUrl={
                  s.tool === "screenshot" && /screenshot captured/i.test(s.result ?? "")
                    ? api.sessionScreenshotUrl(id)
                    : undefined
                }
              />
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
                <div
                  className="mb-[18px] max-w-[88%] self-end whitespace-pre-wrap rounded-xl bg-[#f0f0ea] px-3.5 py-2.5 text-sm leading-normal [overflow-wrap:anywhere]"
                  key={m.id}
                >
                  {m.text}
                </div>
              ) : (
                <p
                  className="my-3.5 whitespace-pre-wrap text-[14.5px] leading-[1.6] [overflow-wrap:anywhere]"
                  key={m.id}
                >
                  {m.text}
                </p>
              ),
            )}

          {session.status === "completed" ? (
            <div className="mt-4 mb-2 rounded-card border border-border bg-surface px-4 py-3.5">
              <h3>Completed report</h3>
              <p className="mb-3 line-clamp-2 text-[13.5px] text-text-2">{session.summary}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className={BTN_OUTLINE_SM} onClick={() => go("report", id)}>
                  Open report <ArrowRight size={13} />
                </button>
                <a className={BTN_OUTLINE_SM} href={api.reportUrl(id)}>
                  <Download size={13} /> Export
                </a>
              </div>
            </div>
          ) : (
            <p className="my-3.5 whitespace-pre-wrap text-[14.5px] leading-[1.6] text-text-2 [overflow-wrap:anywhere]">
              {session.status === "running"
                ? `Running — ${done}/${steps.length} steps done.`
                : "Run failed. Send a follow-up to run the remaining steps again."}
            </p>
          )}

          <div className="sticky bottom-0 mt-auto bg-panel pt-[18px]">
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                className="inline-flex h-7 items-center gap-[5px] rounded-full border border-border bg-surface px-[11px] text-[12.5px] font-medium text-text-2 shadow-[0_2px_8px_rgba(28,28,26,0.08)]"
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

        {paneOpen && !paneExpanded && (
          <hr
            className="absolute inset-y-0 right-[calc(var(--pane-width,620px)_-_4px)] z-[5] m-0 h-auto w-2 cursor-col-resize touch-none border-0 bg-transparent p-0 outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:rounded-[2px] after:bg-transparent after:transition-[background] after:duration-[120ms] hover:after:bg-lime-hover focus-visible:after:bg-lime-hover max-[1100px]:hidden"
            aria-orientation="vertical"
            aria-label="Resize panel"
            aria-valuenow={Math.round(paneWidth)}
            aria-valuemin={PANE_MIN_WIDTH}
            aria-valuemax={clampPaneWidth(window.innerWidth)}
            tabIndex={0}
            title="Drag to resize. Double-click to reset."
            onPointerDown={startPaneResize}
            onKeyDown={resizePaneByKey}
            onDoubleClick={() => setPaneWidth(clampPaneWidth(PANE_DEFAULT_WIDTH))}
          />
        )}

        {paneOpen && (
          <aside
            className="flex min-w-0 flex-col overflow-y-auto border-l border-border bg-panel max-[1100px]:overflow-y-visible max-[1100px]:border-l-0 max-[1100px]:border-t max-[1100px]:border-border"
            aria-label="Report panel"
          >
            <div className="sticky top-0 z-[2] flex h-9 flex-none items-stretch border-b border-border bg-panel px-2.5 max-[760px]:overflow-x-auto">
              <TabList
                label="Panel"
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
              <span className="flex-1" />
              <button
                type="button"
                className={ICON_BTN}
                aria-label={paneExpanded ? "Shrink panel" : "Expand panel"}
                aria-pressed={paneExpanded}
                onClick={() => setPaneExpanded(!paneExpanded)}
              >
                <Plus size={15} strokeWidth={1.5} className={paneExpanded ? "rotate-45" : ""} />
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
              <div className="flex flex-col gap-2 px-4 pt-3.5 pb-6 max-[760px]:pt-3">
                <div className="mb-1.5 flex h-[38px] items-center gap-[9px] rounded-card border border-border bg-surface px-3 text-text-2">
                  <Search size={15} strokeWidth={1.5} />
                  <input
                    className="min-w-0 flex-1 border-0 bg-transparent [font:inherit] focus:outline-none"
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
                      className="w-full rounded-card border border-border bg-surface px-4 py-3.5 text-left hover:bg-panel"
                      onClick={() => setDetail({ kind: "agent" })}
                    >
                      <span className="mb-1.5 flex items-center gap-2.5">
                        {session.status === "completed" ? (
                          <span className="inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] font-semibold text-[#2e9e5b]">
                            <Check size={13} strokeWidth={2.5} /> Finished
                          </span>
                        ) : session.status === "running" ? (
                          <span className="inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] font-semibold text-amber">
                            <Loader2 size={13} className="animate-spin" /> Running
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-[5px] whitespace-nowrap text-[12.5px] font-semibold text-[#8a8a82]">
                            <Pause size={13} strokeWidth={1.5} /> Idle
                          </span>
                        )}
                        <strong className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold">
                          {session.title}
                        </strong>
                        <span className={META}>{duration(session.durationSec)}</span>
                      </span>
                      <span className="line-clamp-2 text-[13.5px] leading-[1.55] text-text-2">
                        {session.summary ||
                          `${done}/${steps.length} steps · ${passed}/${session.testCases.length} tests passed · ${
                            session.runMode === "real" ? "real browser run" : "simulated run"
                          }`}
                      </span>
                    </button>
                    <div className="mb-4 flex gap-[22px]">
                      <div className="flex flex-col">
                        <strong className="text-[26px] font-semibold tracking-[-0.02em]">
                          {stats.findings}
                        </strong>
                        <span className="text-[12.5px] text-text-2">findings</span>
                      </div>
                      <div className="flex flex-col">
                        <strong className="text-[26px] font-semibold tracking-[-0.02em]">
                          {passed}/{session.testCases.length}
                        </strong>
                        <span className="text-[12.5px] text-text-2">tests passed</span>
                      </div>
                      <div className="flex flex-col">
                        <strong className="text-[26px] font-semibold tracking-[-0.02em]">
                          {duration(session.durationSec)}
                        </strong>
                        <span className="text-[12.5px] text-text-2">duration</span>
                      </div>
                    </div>
                    {session.findings.map((f) => (
                      <div
                        className="flex items-center gap-[9px] border-b border-border py-2 text-[13.5px]"
                        key={f.id}
                      >
                        <SeverityPill severity={f.severity} />
                        <span>{f.title}</span>
                      </div>
                    ))}
                  </>
                )}

                {tab === "testcases" && (
                  <>
                    {/* biome-ignore lint/a11y/useSemanticElements: fieldset default styles would break the chip row layout */}
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter test cases">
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
                          className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-[11px] text-[13px] font-medium ${
                            tcFilter === c.id
                              ? "border-border-strong bg-hover text-text"
                              : "border-border bg-surface text-text-2"
                          }`}
                          onClick={() => setTcFilter(c.id)}
                        >
                          {c.label}{" "}
                          <span>
                            {c.id === "all"
                              ? testCases.length
                              : testCases.filter((t) => t.status === c.id).length}
                          </span>
                        </button>
                      ))}
                    </div>
                    <div className="rounded-card border border-border bg-surface px-4 py-0.5">
                      {visibleTestCases.length === 0 && (
                        <p className={`${META} px-0.5 py-2.5`}>No test cases match.</p>
                      )}
                      {visibleTestCases.map((tc) => {
                        const linked = linkedFindings(tc, session.findings);
                        return (
                          <div
                            className="flex flex-wrap items-start gap-3 border-b border-border py-3 last:border-b-0"
                            key={tc.id}
                          >
                            <TestCaseStatusIcon status={tc.status} />
                            <span className="flex min-w-[200px] flex-1 flex-col gap-0.5">
                              <button
                                type="button"
                                className="p-0 text-left text-sm font-semibold leading-[1.4] hover:underline"
                                onClick={() => setDetail({ kind: "testcase", id: tc.id })}
                              >
                                {tc.title}
                              </button>
                              {tc.note && (
                                <span className="line-clamp-2 text-[13px] leading-[1.45] text-text-2">
                                  {tc.note}
                                </span>
                              )}
                              {tc.status === "fail" && linked[0] && (
                                <button
                                  type="button"
                                  className="p-0 text-left text-[12.5px] font-medium text-[#b3261e] hover:underline"
                                  onClick={() => setDetail({ kind: "finding", id: linked[0].id })}
                                >
                                  Finding: {linked[0].title}
                                </button>
                              )}
                            </span>
                            {/* biome-ignore lint/a11y/useSemanticElements: fieldset default styles would break the inline row layout */}
                            <span
                              className="inline-flex gap-1"
                              role="group"
                              aria-label={`Mark ${tc.title}`}
                            >
                              {(["pass", "fail", "blocked", "untested"] as const).map((st) => (
                                <button
                                  type="button"
                                  key={st}
                                  aria-pressed={tc.status === st}
                                  className={`rounded-[6px] border px-2 py-0.5 text-[11.5px] font-semibold ${
                                    tc.status === st
                                      ? TC_BTN_ON[st]
                                      : "border-border bg-surface text-text-2"
                                  }`}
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
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className={BTN_OUTLINE_SM}
                        onClick={() => setShowFindingForm(!showFindingForm)}
                      >
                        <Plus size={13} /> Add finding
                      </button>
                    </div>
                    {showFindingForm && (
                      <form
                        className="mb-5 flex max-w-[672px] flex-col gap-3 rounded-card border border-border bg-surface px-[18px] py-4"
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
                        <label className={FIELD_LABEL}>
                          Title
                          <input
                            className={`${FIELD_CONTROL} h-[38px]`}
                            required
                            value={nf.title}
                            onChange={(e) => setNf({ ...nf, title: e.target.value })}
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
                          <label className={FIELD_LABEL}>
                            Severity
                            <select
                              className={`${FIELD_CONTROL} h-[38px]`}
                              value={nf.severity}
                              onChange={(e) => setNf({ ...nf, severity: e.target.value })}
                            >
                              {["critical", "high", "medium", "low"].map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                          </label>
                          <label className={FIELD_LABEL}>
                            Area
                            <input
                              className={`${FIELD_CONTROL} h-[38px]`}
                              value={nf.area}
                              onChange={(e) => setNf({ ...nf, area: e.target.value })}
                            />
                          </label>
                        </div>
                        <label className={FIELD_LABEL}>
                          Steps to reproduce
                          <textarea
                            className={FIELD_CONTROL}
                            rows={3}
                            value={nf.repro}
                            onChange={(e) => setNf({ ...nf, repro: e.target.value })}
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-3 max-[760px]:grid-cols-1">
                          <label className={FIELD_LABEL}>
                            Expected
                            <input
                              className={`${FIELD_CONTROL} h-[38px]`}
                              value={nf.expected}
                              onChange={(e) => setNf({ ...nf, expected: e.target.value })}
                            />
                          </label>
                          <label className={FIELD_LABEL}>
                            Actual
                            <input
                              className={`${FIELD_CONTROL} h-[38px]`}
                              value={nf.actual}
                              onChange={(e) => setNf({ ...nf, actual: e.target.value })}
                            />
                          </label>
                        </div>
                        <label className={FIELD_LABEL}>
                          Evidence (link or note)
                          <input
                            className={`${FIELD_CONTROL} h-[38px]`}
                            value={nf.evidence}
                            onChange={(e) => setNf({ ...nf, evidence: e.target.value })}
                          />
                        </label>
                        <button
                          className="inline-flex h-9 items-center justify-center gap-[7px] self-start rounded-[6px] bg-lime px-4 text-sm font-semibold text-black no-underline hover:bg-lime-hover"
                          type="submit"
                        >
                          Save finding
                        </button>
                      </form>
                    )}
                    {visibleFindings.length === 0 ? (
                      <p className={META}>
                        No findings{session.status === "running" ? " yet — run in progress." : "."}
                      </p>
                    ) : (
                      visibleFindings.map((f) => (
                        <button
                          type="button"
                          key={f.id}
                          className="mb-2 flex w-full items-center gap-2.5 rounded-card border border-border bg-surface px-3.5 py-3 text-left hover:bg-panel"
                          onClick={() => setDetail({ kind: "finding", id: f.id })}
                        >
                          <SeverityPill severity={f.severity} />
                          <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm font-semibold">
                            {f.title}
                          </span>
                          <span className={META}>
                            {f.area} · {f.status}
                          </span>
                        </button>
                      ))
                    )}
                  </>
                )}

                {tab === "details" && (
                  <>
                    <label className="mb-4 flex flex-col gap-1.5 font-medium">
                      Charter
                      <textarea
                        className={FIELD_CONTROL}
                        rows={3}
                        aria-label="Charter"
                        {...metaField("charter")}
                      />
                    </label>
                    <label className="mb-4 flex flex-col gap-1.5 font-medium">
                      Session notes
                      <textarea
                        className={FIELD_CONTROL}
                        rows={5}
                        placeholder="Manual observations, charter notes…"
                        {...metaField("notes")}
                      />
                    </label>
                    <label className="mb-4 flex flex-col gap-1.5 font-medium">
                      Playwright script (automation-ready)
                      <textarea
                        className={FIELD_CONTROL}
                        rows={7}
                        placeholder={
                          "// Paste or draft a Playwright test.\n// v1 does not execute it yet — the runner comes next."
                        }
                        {...metaField("script")}
                      />
                    </label>
                    <p className={META}>
                      Provider: {session.providerName} · Model:{" "}
                      {session.model && session.model !== "—" ? session.model : "provider default"}
                      <br />
                      Created {timeAgo(session.createdAt)} · {session.platform} ·{" "}
                      {session.runMode === "real" ? "real browser run" : "simulated run"}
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
