import type { KnowledgeEntry, Provider, Rule, Session, Settings } from "@fharentic/shared/types";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleHelp,
  ClipboardList,
  Download,
  FlaskConical,
  Globe,
  Home,
  Layers,
  Loader2,
  Menu,
  Mic,
  Monitor,
  Paperclip,
  Play,
  Plus,
  Search,
  Settings as SettingsIcon,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import { CHECKLIST, clock, duration, reportStats, timeAgo, toggleChecklist } from "./lib";

type View =
  | "home"
  | "new"
  | "sessions"
  | "session"
  | "report"
  | "runs"
  | "run-groups"
  | "quarantine"
  | "rules"
  | "knowledge"
  | "settings";

const NAV: { view: View; label: string; icon: typeof Home }[] = [
  { view: "home", label: "Home", icon: Home },
  { view: "new", label: "New session", icon: Plus },
  { view: "sessions", label: "Sessions", icon: FlaskConical },
  { view: "runs", label: "Runs", icon: Play },
  { view: "quarantine", label: "Quarantine", icon: ShieldAlert },
  { view: "rules", label: "Rules", icon: ClipboardList },
  { view: "knowledge", label: "Knowledge", icon: BookOpen },
];

const PLATFORMS = [
  { name: "Web", icon: Globe },
  { name: "iOS", icon: Smartphone },
  { name: "Android", icon: Smartphone },
  { name: "macOS", icon: Monitor },
] as const;

const SUGGESTIONS = [
  {
    icon: Bug,
    title: "Exploratory checkout sweep",
    desc: "Cart, discount, payment, receipt, refund",
    prompt:
      "Explore the checkout flow: add items, apply a discount voucher twice, pay, check the receipt, then refund one item.",
  },
  {
    icon: ShieldAlert,
    title: "Auth hardening pass",
    desc: "Login, lockout, password reset, session expiry",
    prompt:
      "Test sign-in with wrong passwords until lockout, then the password reset flow and whether old sessions survive a password change.",
  },
  {
    icon: Layers,
    title: "Forms and empty states",
    desc: "Invalid input, empty lists, keyboard-only",
    prompt:
      "Sweep every form with empty and malformed input, check empty states, and complete the main form keyboard-only.",
  },
  {
    icon: Zap,
    title: "Regression smoke",
    desc: "The five flows that must never break",
    prompt:
      "Run a regression smoke over login, search, create, edit, and delete on the main entity.",
  },
];

function StatusPill({ status }: { status: Session["status"] }) {
  return <span className={`pill pill-${status}`}>{status[0].toUpperCase() + status.slice(1)}</span>;
}
function SeverityPill({ severity }: { severity: string }) {
  return (
    <span className={`pill pill-sev-${severity}`}>
      {severity[0].toUpperCase() + severity.slice(1)}
    </span>
  );
}
function EmptyState({
  icon: Icon,
  title,
  desc,
  action,
}: {
  icon: typeof Home;
  title: string;
  desc: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-tile">
        <Icon size={18} strokeWidth={1.5} />
      </div>
      <h3>{title}</h3>
      <p>{desc}</p>
      {action}
    </div>
  );
}
function SkeletonCards({ n = 3 }: { n?: number }) {
  const placeholders = Array.from({ length: n }, (_, i) => `skeleton-${i}`);
  return (
    <div role="status" aria-label="Loading">
      {placeholders.map((key) => (
        <div className="card session-card skeleton" key={key}>
          <div className="sk sk-thumb" />
          <div className="sk-lines">
            <div className="sk" style={{ width: "55%" }} />
            <div className="sk" style={{ width: "35%" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const [view, setView] = useState<View>("home");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [palette, setPalette] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [error, setError] = useState("");

  const refreshSessions = useCallback(async () => {
    try {
      setSessions(await api.sessions());
    } catch {
      setError("Cannot reach the Fharentic API. Is the server running on port 8787?");
    }
  }, []);

  useEffect(() => {
    void refreshSessions();
    api
      .settings()
      .then(setSettings)
      .catch(() => undefined);
    const t = setInterval(refreshSessions, 2500);
    return () => clearInterval(t);
  }, [refreshSessions]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (v: View, id?: string) => {
    setView(v);
    if (id) setSessionId(id);
    setSidebarOpen(false);
    window.scrollTo(0, 0);
  };

  const titles: Record<View, string> = {
    home: "Home",
    new: "New session",
    sessions: "Sessions",
    session: "Session",
    report: "Report",
    runs: "Runs",
    "run-groups": "Run groups",
    quarantine: "Quarantine",
    rules: "Rules",
    knowledge: "Knowledge",
    settings: "Settings",
  };
  const usage = useMemo(() => {
    const done = (sessions ?? []).filter((s) => s.status === "completed").length;
    return Math.min(100, done * 8);
  }, [sessions]);

  return (
    <div className="shell">
      {sidebarOpen && (
        <button
          type="button"
          className="scrim"
          aria-label="Close sidebar"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`} aria-label="Sidebar">
        {view === "settings" ? (
          <>
            <button type="button" className="nav-row" onClick={() => go("home")}>
              <ArrowLeft size={16} strokeWidth={1.5} /> Back to app
            </button>
            <div className="side-section">Settings</div>
            <button type="button" className="nav-row selected">
              <SettingsIcon size={16} strokeWidth={1.5} /> Profile
            </button>
            <button type="button" className="nav-row" onClick={() => go("rules")}>
              <ClipboardList size={16} strokeWidth={1.5} /> Testing rules
            </button>
          </>
        ) : (
          <>
            <button type="button" className="workspace-row" aria-label="Workspace switcher">
              <span className="avatar-tile">{(settings?.workspace ?? "f")[0].toUpperCase()}</span>
              <span className="workspace-name">{settings?.workspace ?? "faray"}</span>
              <ChevronDown size={14} strokeWidth={1.5} />
            </button>
            <button type="button" className="search-row" onClick={() => setPalette(true)}>
              <Search size={15} strokeWidth={1.5} /> Search
              <kbd>Ctrl K</kbd>
            </button>
            <nav>
              {NAV.map(({ view: v, label, icon: Icon }) => (
                <button
                  type="button"
                  key={v}
                  className={`nav-row ${view === v || (v === "sessions" && (view === "session" || view === "report")) ? "selected" : ""}`}
                  onClick={() => go(v)}
                >
                  <Icon size={16} strokeWidth={1.5} /> {label}
                  {v === "sessions" && sessions && (
                    <span className="nav-count">{sessions.length}</span>
                  )}
                </button>
              ))}
            </nav>
            <div className="side-bottom">
              <div className="usage-card">
                <div className="usage-head">
                  <span>Simulated runs</span>
                  <span>{usage}%</span>
                </div>
                <div className="usage-bar">
                  <div style={{ width: `${usage}%` }} />
                </div>
                <p>v1 runs are simulated locally. Connect a provider to go live.</p>
              </div>
              <button type="button" className="nav-row" onClick={() => go("settings")}>
                <SettingsIcon size={16} strokeWidth={1.5} /> Settings
              </button>
              <button type="button" className="nav-row" onClick={() => go("knowledge")}>
                <CircleHelp size={16} strokeWidth={1.5} /> Help &amp; updates
              </button>
            </div>
          </>
        )}
      </aside>

      <main className="main">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn menu-btn"
            aria-label="Open sidebar"
            onClick={() => setSidebarOpen(true)}
          >
            <Menu size={18} strokeWidth={1.5} />
          </button>
          <span className="crumb">{titles[view]}</span>
          <span className="sim-badge" title="v1 has no AI provider or real browser yet">
            <Sparkles size={12} /> Simulated runs
          </span>
        </header>
        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        {view === "home" && <HomeView go={go} sessions={sessions} settings={settings} />}
        {view === "new" && <NewSession go={go} refresh={refreshSessions} />}
        {view === "sessions" && <SessionsView go={go} sessions={sessions} />}
        {view === "session" && sessionId && (
          <SessionDetail key={sessionId} id={sessionId} go={go} refresh={refreshSessions} />
        )}
        {view === "report" && sessionId && <ReportView id={sessionId} go={go} />}
        {view === "runs" && <RunsView go={go} sessions={sessions} />}
        {view === "run-groups" && (
          <div className="page">
            <h1>Run groups</h1>
            <EmptyState
              icon={Layers}
              title="No run groups yet"
              desc="Group sessions to run them together on a schedule."
              action={
                <button type="button" className="btn-primary" onClick={() => go("new")}>
                  New session <ArrowRight size={15} />
                </button>
              }
            />
          </div>
        )}
        {view === "quarantine" && <QuarantineView sessions={sessions} refresh={refreshSessions} />}
        {view === "rules" && <RulesView />}
        {view === "knowledge" && <KnowledgeView />}
        {view === "settings" && settings && (
          <SettingsView settings={settings} onSaved={setSettings} />
        )}
      </main>

      {palette && <Palette close={() => setPalette(false)} go={go} sessions={sessions ?? []} />}
    </div>
  );
}

// --- Views ------------------------------------------------------------------
type Go = (v: View, id?: string) => void;

function HomeView({
  go,
  sessions,
  settings,
}: {
  go: Go;
  sessions: Session[] | null;
  settings: Settings | null;
}) {
  const [checklist, setChecklist] = useState<Record<string, boolean>>({});
  useEffect(() => {
    api
      .checklist()
      .then(setChecklist)
      .catch(() => undefined);
  }, []);
  const toggle = (id: string) => {
    const next = toggleChecklist(checklist, id);
    setChecklist(next);
    void api.saveChecklist(next);
  };
  const recent = (sessions ?? []).slice(0, 3);
  return (
    <div className="page home-grid">
      <div>
        <h1>Welcome{settings ? `, ${settings.name}` : ""}</h1>
        <p className="lede">
          Your QA workspace for manual exploration and automation runs. Describe what to test,
          follow the steps, and export the report.
        </p>
        <div className="card checklist">
          {CHECKLIST.map((item) => (
            <div className="check-row" key={item.id}>
              <button
                type="button"
                className="check-btn"
                aria-label={`Mark ${item.title}`}
                aria-pressed={Boolean(checklist[item.id])}
                onClick={() => toggle(item.id)}
              >
                {checklist[item.id] ? (
                  <span className="check-done">
                    <Check size={13} strokeWidth={2.5} />
                  </span>
                ) : (
                  <Circle size={20} strokeWidth={1.5} />
                )}
              </button>
              <div className="check-text">
                <strong className={checklist[item.id] ? "struck" : ""}>{item.title}</strong>
                <span>{item.desc}</span>
              </div>
              <ChevronRight size={16} strokeWidth={1.5} className="muted" />
            </div>
          ))}
        </div>
        <h2>Recent sessions</h2>
        {sessions === null ? (
          <SkeletonCards n={2} />
        ) : recent.length === 0 ? (
          <EmptyState
            icon={FlaskConical}
            title="No sessions yet"
            desc="Start your first exploratory session."
            action={
              <button type="button" className="btn-primary" onClick={() => go("new")}>
                New session <ArrowRight size={15} />
              </button>
            }
          />
        ) : (
          recent.map((s) => <SessionCard key={s.id} s={s} go={go} />)
        )}
      </div>
      <aside className="right-rail">
        <div className="card rail-card">
          <h3>How v1 works</h3>
          <ul>
            <li>
              Runs are <strong>simulated locally</strong> — no AI provider or real browser yet.
            </li>
            <li>Manual QA is real: charter, test cases, findings, notes, Markdown export.</li>
            <li>
              Automation-ready: each session carries a Playwright script field for the future
              runner.
            </li>
          </ul>
        </div>
        <div className="card rail-card">
          <h3>Shortcuts</h3>
          <p>
            <kbd>Ctrl K</kbd> command palette
          </p>
          <p>
            <kbd>Esc</kbd> close dialogs
          </p>
        </div>
      </aside>
    </div>
  );
}

function Composer({
  value,
  setValue,
  onSend,
  placeholder,
  busy,
  pill,
}: {
  value: string;
  setValue: (v: string) => void;
  onSend: () => void;
  placeholder: string;
  busy?: boolean;
  pill?: React.ReactNode;
}) {
  return (
    <div className="composer">
      <textarea
        value={value}
        placeholder={placeholder}
        rows={3}
        aria-label="Prompt"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) onSend();
        }}
      />
      <div className="composer-bar">
        <button type="button" className="icon-btn" aria-label="Attach file">
          <Paperclip size={16} strokeWidth={1.5} />
        </button>
        <span className="mode-pill">Explore</span>
        {pill ?? <span className="mode-pill muted-pill">Simulated</span>}
        <span className="spacer" />
        <button type="button" className="icon-btn" aria-label="Voice input">
          <Mic size={16} strokeWidth={1.5} />
        </button>
        <button
          type="button"
          className="send-btn"
          aria-label="Send"
          disabled={busy || !value.trim()}
          onClick={onSend}
        >
          {busy ? <Loader2 size={16} className="spin" /> : <ArrowUp size={16} strokeWidth={2} />}
        </button>
      </div>
    </div>
  );
}

function NewSession({ go, refresh }: { go: Go; refresh: () => Promise<void> }) {
  const [platform, setPlatform] = useState<string>("Web");
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerId, setProviderId] = useState<string>("");
  useEffect(() => {
    api
      .providers()
      .then((r) => {
        setProviders(r.providers);
        setProviderId(r.activeProviderId);
      })
      .catch(() => undefined);
  }, []);
  const send = async () => {
    if (!prompt.trim()) return;
    setBusy(true);
    try {
      const s = await api.createSession(
        prompt.trim(),
        platform,
        "Explore",
        providerId || undefined,
      );
      await refresh();
      go("session", s.id);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="page narrow">
      <h1>New session</h1>
      <p className="lede">
        Write a test charter in plain language. Fharentic plans the steps and test cases; in v1 the
        run itself is simulated and labelled as such.
      </p>
      <div className="segmented" role="tablist" aria-label="Platform">
        {PLATFORMS.map(({ name, icon: Icon }) => (
          <button
            type="button"
            key={name}
            role="tab"
            aria-selected={platform === name}
            className={platform === name ? "seg selected" : "seg"}
            onClick={() => setPlatform(name)}
          >
            <Icon size={14} strokeWidth={1.5} /> {name}
          </button>
        ))}
      </div>
      <Composer
        value={prompt}
        setValue={setPrompt}
        onSend={send}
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
        Ctrl+Enter to start. Edit the charter, notes, and Playwright script inside the session.
      </p>
      <h2>Start from a suggestion</h2>
      <div className="suggest-grid">
        {SUGGESTIONS.map(({ icon: Icon, title, desc, prompt: p }) => (
          <button type="button" className="card suggest" key={title} onClick={() => setPrompt(p)}>
            <span className="icon-tile">
              <Icon size={16} strokeWidth={1.5} />
            </span>
            <strong>{title}</strong>
            <span>{desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function SessionCard({ s, go }: { s: Session; go: Go }) {
  const done = s.steps.filter((x) => x.status === "done").length;
  return (
    <button type="button" className="card session-card" onClick={() => go("session", s.id)}>
      <span className="thumb" aria-hidden>
        <FlaskConical size={20} strokeWidth={1.25} />
        <span>{s.platform}</span>
      </span>
      <span className="session-main">
        <strong>
          {s.title}
          {s.seed && <span className="seed-tag">example</span>}
        </strong>
        <span className="meta">
          {timeAgo(s.createdAt)} · {s.platform} · <StatusPill status={s.status} />
          {s.findings.length > 0 && (
            <>
              {" "}
              · {s.findings.length} finding{s.findings.length > 1 ? "s" : ""}
            </>
          )}
        </span>
      </span>
      <span className="session-side">
        {duration(s.durationSec)}
        <br />
        {done}/{s.steps.length} steps
      </span>
    </button>
  );
}

function SessionsView({ go, sessions }: { go: Go; sessions: Session[] | null }) {
  const [tab, setTab] = useState<string>("all");
  const tabs = ["all", "running", "completed", "failed"] as const;
  const filtered = (sessions ?? []).filter((s) => tab === "all" || s.status === tab);
  return (
    <div className="page">
      <div className="page-head">
        <h1>Sessions</h1>
        <button type="button" className="btn-primary" onClick={() => go("new")}>
          New session <ArrowRight size={15} />
        </button>
      </div>
      <div className="segmented" role="tablist" aria-label="Status filter">
        {tabs.map((t) => (
          <button
            type="button"
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? "seg selected" : "seg"}
            onClick={() => setTab(t)}
          >
            {t[0].toUpperCase() + t.slice(1)}
            <span className="seg-count">
              {t === "all"
                ? (sessions?.length ?? 0)
                : (sessions ?? []).filter((s) => s.status === t).length}
            </span>
          </button>
        ))}
      </div>
      {sessions === null ? (
        <SkeletonCards />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={FlaskConical}
          title="No sessions here"
          desc="Sessions with this status will appear here."
          action={
            <button type="button" className="btn-primary" onClick={() => go("new")}>
              New session
            </button>
          }
        />
      ) : (
        filtered.map((s) => <SessionCard key={s.id} s={s} go={go} />)
      )}
    </div>
  );
}

function useSession(id: string) {
  const [session, setSession] = useState<Session | null>(null);
  const load = useCallback(async () => {
    try {
      setSession(await api.session(id));
    } catch {
      /* keep last */
    }
  }, [id]);
  useEffect(() => {
    void load();
    const t = setInterval(load, 1200);
    return () => clearInterval(t);
  }, [load]);
  return { session, setSession, load };
}

function FindingCard({
  f,
  sessionId,
  reload,
}: {
  f: Session["findings"][number];
  sessionId: string;
  reload: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="card finding">
      <button
        type="button"
        className="finding-head"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <SeverityPill severity={f.severity} />
        <strong>{f.title}</strong>
        <span className="meta">
          {f.area} · {f.status}
        </span>
        <ChevronDown size={15} className={open ? "rot" : ""} />
      </button>
      {open && (
        <div className="finding-body">
          <p>{f.description}</p>
          <h4>Steps to reproduce</h4>
          <pre>{f.repro}</pre>
          <p>
            <strong>Expected:</strong> {f.expected || "—"}
          </p>
          <p>
            <strong>Actual:</strong> {f.actual || "—"}
          </p>
          {f.evidence && (
            <p>
              <strong>Evidence:</strong> {f.evidence}
            </p>
          )}
          <div className="row-gap">
            {f.status !== "quarantined" && (
              <button
                type="button"
                className="btn-ghost"
                onClick={async () => {
                  await api.setFindingStatus(f.id, "quarantined");
                  reload();
                }}
              >
                Quarantine
              </button>
            )}
            {f.status !== "resolved" && (
              <button
                type="button"
                className="btn-ghost"
                onClick={async () => {
                  await api.setFindingStatus(f.id, "resolved");
                  reload();
                }}
              >
                Mark resolved
              </button>
            )}
            {f.status !== "open" && (
              <button
                type="button"
                className="btn-ghost"
                onClick={async () => {
                  await api.setFindingStatus(f.id, "open");
                  reload();
                }}
              >
                Reopen
              </button>
            )}
            <span className="meta">session {sessionId}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function SessionDetail({ id, go, refresh }: { id: string; go: Go; refresh: () => Promise<void> }) {
  const { session, load } = useSession(id);
  const [followUp, setFollowUp] = useState("");
  const [tab, setTab] = useState<"report" | "details">("report");
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<string | null>(null);
  const [script, setScript] = useState<string | null>(null);
  const [charter, setCharter] = useState<string | null>(null);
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

  const sendFollowUp = async () => {
    if (!followUp.trim()) return;
    await api.message(id, followUp.trim());
    setFollowUp("");
    await load();
    void refresh();
  };
  const saveMeta = async () => {
    await api.saveMeta(id, {
      charter: charter ?? session.charter,
      notes: notes ?? session.notes,
      script: script ?? session.script,
    });
    await load();
  };

  return (
    <div className="detail-grid">
      <section className="detail-center" aria-label="Session timeline">
        <h1 className="detail-title">{session.title}</h1>
        <p className="meta">
          {session.platform} · {session.providerName} · {session.model} ·{" "}
          <StatusPill status={session.status} /> · simulated run (v1)
        </p>

        <div className="card prompt-card">
          <span className="meta">Charter</span>
          <textarea
            className="inline-edit"
            rows={2}
            aria-label="Charter"
            value={charter ?? session.charter}
            onChange={(e) => setCharter(e.target.value)}
            onBlur={saveMeta}
          />
        </div>

        {session.messages
          .filter((m) => m.role === "agent")
          .map((m) => (
            <div className="agent-note" key={m.id}>
              {m.text}
            </div>
          ))}

        <h2>
          Steps{" "}
          <span className="meta">
            {done}/{session.steps.length}
          </span>
        </h2>
        <div className="steps">
          {session.steps.map((s) => (
            <div className="step" key={s.id}>
              <button
                type="button"
                className="step-head"
                aria-expanded={Boolean(openSteps[s.id])}
                onClick={() => setOpenSteps({ ...openSteps, [s.id]: !openSteps[s.id] })}
              >
                {s.status === "done" ? (
                  <span className="check-done">
                    <Check size={12} strokeWidth={2.5} />
                  </span>
                ) : s.status === "running" ? (
                  <Loader2 size={16} className="spin lime" />
                ) : s.status === "failed" ? (
                  <X size={16} className="red" />
                ) : (
                  <Circle size={16} strokeWidth={1.5} className="muted" />
                )}
                <span className="step-label">{s.label}</span>
                <span className="meta">{clock(s.at)}</span>
                <ChevronDown size={14} className={openSteps[s.id] ? "rot" : ""} />
              </button>
              {openSteps[s.id] && <p className="step-detail">{s.detail}</p>}
            </div>
          ))}
        </div>

        <h2>
          Test cases{" "}
          <span className="meta">
            {passed}/{session.testCases.length} passed
          </span>
        </h2>
        <div className="card tc-card">
          {session.testCases.map((tc) => (
            <div className="tc-row" key={tc.id}>
              <span className="tc-title">{tc.title}</span>
              {/* biome-ignore lint/a11y/useSemanticElements: fieldset default styles would break the inline row layout */}
              <span className="tc-actions" role="group" aria-label={`Mark ${tc.title}`}>
                {(["pass", "fail", "blocked", "untested"] as const).map((st) => (
                  <button
                    type="button"
                    key={st}
                    aria-pressed={tc.status === st}
                    className={`tc-btn ${tc.status === st ? `on tc-${st}` : ""}`}
                    onClick={async () => {
                      await api.setTestCase(id, tc.id, st);
                      await load();
                    }}
                  >
                    {st}
                  </button>
                ))}
              </span>
            </div>
          ))}
        </div>

        <div className="page-head">
          <h2>Findings</h2>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => setShowFindingForm(!showFindingForm)}
          >
            <Plus size={14} /> Add finding
          </button>
        </div>
        {showFindingForm && (
          <form
            className="card form-card"
            onSubmit={async (e) => {
              e.preventDefault();
              await api.addFinding(id, nf);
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
                <input value={nf.area} onChange={(e) => setNf({ ...nf, area: e.target.value })} />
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
        {session.findings.length === 0 ? (
          <p className="meta">
            No findings yet{session.status === "running" ? " — run in progress." : "."}
          </p>
        ) : (
          session.findings.map((f) => <FindingCard key={f.id} f={f} sessionId={id} reload={load} />)
        )}

        <div className="followup">
          <Composer
            value={followUp}
            setValue={setFollowUp}
            onSend={sendFollowUp}
            placeholder="Follow up: re-check an area, dig into a finding…"
          />
        </div>
      </section>

      <aside className="detail-right" aria-label="Report panel">
        <div className="segmented small" role="tablist" aria-label="Panel">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "report"}
            className={tab === "report" ? "seg selected" : "seg"}
            onClick={() => setTab("report")}
          >
            Report
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "details"}
            className={tab === "details" ? "seg selected" : "seg"}
            onClick={() => setTab("details")}
          >
            Details
          </button>
        </div>
        {tab === "report" ? (
          <>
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
            <button type="button" className="btn-primary wide" onClick={() => go("report", id)}>
              Open report <ArrowRight size={15} />
            </button>
            <a className="btn-ghost wide" href={`/api/sessions/${id}/report.md`}>
              <Download size={14} /> Export Markdown
            </a>
            {session.summary && (
              <div className="card rail-card">
                <h3>Summary</h3>
                <p>{session.summary}</p>
              </div>
            )}
            {session.findings.map((f) => (
              <div className="mini-finding" key={f.id}>
                <SeverityPill severity={f.severity} />
                <span>{f.title}</span>
              </div>
            ))}
          </>
        ) : (
          <>
            <label className="field">
              Session notes
              <textarea
                rows={5}
                value={notes ?? session.notes}
                placeholder="Manual observations, charter notes…"
                onChange={(e) => setNotes(e.target.value)}
                onBlur={saveMeta}
              />
            </label>
            <label className="field">
              Playwright script (automation-ready)
              <textarea
                rows={7}
                className="mono"
                value={script ?? session.script}
                placeholder={
                  "// Paste or draft a Playwright test.\n// v1 does not execute it yet — the runner comes next."
                }
                onChange={(e) => setScript(e.target.value)}
                onBlur={saveMeta}
              />
            </label>
            <p className="meta">
              Provider: {session.providerName} · Model: {session.model}
              <br />
              Created {timeAgo(session.createdAt)} · {session.platform}
            </p>
          </>
        )}
      </aside>
    </div>
  );
}

function ReportView({ id, go }: { id: string; go: Go }) {
  const { session, load } = useSession(id);
  const [followUp, setFollowUp] = useState("");
  if (!session)
    return (
      <div className="page">
        <div className="center-spinner">
          <Loader2 className="spin" />
        </div>
      </div>
    );
  const stats = reportStats(session);
  return (
    <div className="page">
      <div className="page-head">
        <h1>{session.title}</h1>
        <a className="btn-primary" href={`/api/sessions/${id}/report.md`}>
          <Download size={15} /> Export Markdown
        </a>
      </div>
      <p className="meta">
        {session.platform} · {session.providerName} · simulated run (v1) ·{" "}
        {timeAgo(session.createdAt)}
      </p>
      <div className="stat-cards">
        <div className="card stat-card">
          <strong>{stats.findings}</strong>
          <span>findings</span>
        </div>
        <div className="card stat-card">
          <strong>{stats.criticalHigh}</strong>
          <span>critical + high</span>
        </div>
        <div className="card stat-card">
          <strong>
            {stats.testsPassed}/{stats.testsTotal}
          </strong>
          <span>tests passed</span>
        </div>
        <div className="card stat-card">
          <strong>{duration(session.durationSec)}</strong>
          <span>duration</span>
        </div>
      </div>
      <h2>Summary</h2>
      <p className="prose">{session.summary || "Run has not finished yet."}</p>
      <h2>Test cases</h2>
      <div className="card tc-card">
        {session.testCases.map((tc) => (
          <div className="tc-row" key={tc.id}>
            <span className="tc-title">{tc.title}</span>
            <span className={`pill pill-tc-${tc.status}`}>{tc.status}</span>
          </div>
        ))}
      </div>
      <h2>Findings</h2>
      {session.findings.length === 0 ? (
        <EmptyState icon={Bug} title="No findings" desc="Nothing recorded for this session yet." />
      ) : (
        <div className="card table-card">
          <table>
            <thead>
              <tr>
                <th>Severity</th>
                <th>Finding</th>
                <th>Area</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {session.findings.map((f) => (
                <tr key={f.id}>
                  <td>
                    <SeverityPill severity={f.severity} />
                  </td>
                  <td>{f.title}</td>
                  <td>{f.area}</td>
                  <td>{f.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {session.findings.map((f) => (
        <FindingCard key={f.id} f={f} sessionId={id} reload={load} />
      ))}
      <h2>Follow up</h2>
      <Composer
        value={followUp}
        setValue={setFollowUp}
        placeholder="Ask for a re-check…"
        onSend={async () => {
          if (!followUp.trim()) return;
          await api.message(id, followUp.trim());
          setFollowUp("");
          go("session", id);
        }}
      />
    </div>
  );
}

function RunsView({ go, sessions }: { go: Go; sessions: Session[] | null }) {
  if (sessions === null)
    return (
      <div className="page">
        <h1>Runs</h1>
        <SkeletonCards />
      </div>
    );
  return (
    <div className="page">
      <div className="page-head">
        <h1>Runs</h1>
        <button type="button" className="btn-ghost" onClick={() => go("run-groups")}>
          Run groups
        </button>
      </div>
      {sessions.length === 0 ? (
        <EmptyState
          icon={Play}
          title="No runs yet"
          desc="Each session you start becomes a run here."
          action={
            <button type="button" className="btn-primary" onClick={() => go("new")}>
              New session
            </button>
          }
        />
      ) : (
        <div className="card table-card">
          <table>
            <thead>
              <tr>
                <th>Run</th>
                <th>Provider</th>
                <th>Status</th>
                <th>Findings</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id} className="clickable" onClick={() => go("session", s.id)}>
                  <td>{s.title}</td>
                  <td>{s.providerName}</td>
                  <td>
                    <StatusPill status={s.status} />
                  </td>
                  <td className="num">{s.findings.length}</td>
                  <td className="num">{timeAgo(s.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function QuarantineView({
  sessions,
  refresh,
}: {
  sessions: Session[] | null;
  refresh: () => Promise<void>;
}) {
  const [tab, setTab] = useState("quarantined");
  const all = (sessions ?? []).flatMap((s) =>
    s.findings.map((f) => ({ ...f, sessionTitle: s.title })),
  );
  const items = all.filter((f) => f.status === tab);
  return (
    <div className="page">
      <h1>Quarantine</h1>
      <p className="lede">Flaky or known-broken checks, parked so they stop blocking the signal.</p>
      <div className="underline-tabs" role="tablist" aria-label="Finding status">
        {["quarantined", "open", "resolved"].map((t) => (
          <button
            type="button"
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={tab === t ? "utab selected" : "utab"}
            onClick={() => setTab(t)}
          >
            {t[0].toUpperCase() + t.slice(1)}
            <span className="seg-count">{all.filter((f) => f.status === t).length}</span>
          </button>
        ))}
      </div>
      {items.length === 0 ? (
        <EmptyState
          icon={ShieldAlert}
          title={`Nothing ${tab}`}
          desc="Findings you quarantine from a session report will land here."
        />
      ) : (
        <div className="card table-card">
          <table>
            <thead>
              <tr>
                <th>Severity</th>
                <th>Finding</th>
                <th>Session</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {items.map((f) => (
                <tr key={f.id}>
                  <td>
                    <SeverityPill severity={f.severity} />
                  </td>
                  <td>{f.title}</td>
                  <td>{f.sessionTitle}</td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={async () => {
                        await api.setFindingStatus(
                          f.id,
                          tab === "quarantined" ? "open" : "quarantined",
                        );
                        await refresh();
                      }}
                    >
                      {tab === "quarantined" ? "Release" : "Quarantine"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RulesView() {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [query, setQuery] = useState("");
  const [form, setForm] = useState({ name: "", group: "General", description: "" });
  const load = useCallback(async () => setRules(await api.rules()), []);
  useEffect(() => {
    void load();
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
          await api.addRule(form.name, form.group, form.description);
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
                        await api.toggleRule(r.id, !r.enabled);
                        await load();
                      }}
                    >
                      <span />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete ${r.name}`}
                      onClick={async () => {
                        await api.deleteRule(r.id);
                        await load();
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

function KnowledgeView() {
  const [entries, setEntries] = useState<KnowledgeEntry[] | null>(null);
  const [form, setForm] = useState({ group: "Product", title: "", body: "" });
  const load = useCallback(async () => setEntries(await api.knowledge()), []);
  useEffect(() => {
    void load();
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
            <strong>{g}</strong>
            <span>{(entries ?? []).filter((e) => e.group === g).length} entries</span>
          </div>
        ))}
      </div>
      <form
        className="card form-card"
        onSubmit={async (e) => {
          e.preventDefault();
          await api.addKnowledge(form.group, form.title, form.body);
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

function SettingsView({
  settings,
  onSaved,
}: {
  settings: Settings;
  onSaved: (s: Settings) => void;
}) {
  const [form, setForm] = useState(settings);
  const [saved, setSaved] = useState(false);
  return (
    <div className="page narrow">
      <h1>Profile</h1>
      <form
        className="card form-card"
        onSubmit={async (e) => {
          e.preventDefault();
          onSaved(await api.saveSettings(form));
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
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
        <div className="form-2">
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
        </div>
        <button className="btn-primary" type="submit">
          {saved ? "Saved ✓" : "Save"}
        </button>
      </form>
      <ProvidersSection />
    </div>
  );
}

function ProvidersSection() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [activeId, setActiveId] = useState("");
  const [testResult, setTestResult] = useState<Record<string, string>>({});
  const [form, setForm] = useState({ name: "", baseUrl: "", model: "", apiKey: "" });
  const load = useCallback(async () => {
    const r = await api.providers();
    setProviders(r.providers);
    setActiveId(r.activeProviderId);
  }, []);
  useEffect(() => {
    void load();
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
    <section aria-label="LLM providers">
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
                  setTestResult({ ...testResult, [p.id]: "Testing…" });
                  const r = await api.testProvider(p.id);
                  setTestResult((prev) => ({ ...prev, [p.id]: `${r.ok ? "✓" : "✗"} ${r.detail}` }));
                  await load();
                }}
              >
                Test connection
              </button>
              {activeId !== p.id && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={async () => {
                    await api.setActiveProvider(p.id);
                    await load();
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
                    await api.deleteProvider(p.id);
                    await load();
                  }}
                >
                  <Trash2 size={15} strokeWidth={1.5} />
                </button>
              )}
            </div>
            {(p.kind === "custom" || p.kind === "cli") && <ProviderEdit p={p} reload={load} />}
          </div>
        ))}
      </div>

      <form
        className="card form-card"
        onSubmit={async (e) => {
          e.preventDefault();
          await api.addProvider(form);
          setForm({ name: "", baseUrl: "", model: "", apiKey: "" });
          await load();
        }}
      >
        <h3>Add custom provider</h3>
        <div className="form-2">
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
        </div>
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

function ProviderEdit({ p, reload }: { p: Provider; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [model, setModel] = useState(p.model);
  const [baseUrl, setBaseUrl] = useState(p.baseUrl);
  const [command, setCommand] = useState(p.command);
  const [apiKey, setApiKey] = useState("");
  if (!open)
    return (
      <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>
        Edit
      </button>
    );
  return (
    <form
      className="provider-edit"
      onSubmit={async (e) => {
        e.preventDefault();
        await api.updateProvider(p.id, {
          model,
          baseUrl,
          command,
          ...(apiKey ? { apiKey } : {}),
        });
        setApiKey("");
        setOpen(false);
        await reload();
      }}
    >
      <label>
        Model
        <input value={model} onChange={(e) => setModel(e.target.value)} />
      </label>
      {p.kind === "custom" && (
        <>
          <label>
            Base URL
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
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
          <input value={command} onChange={(e) => setCommand(e.target.value)} />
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

function Palette({ close, go, sessions }: { close: () => void; go: Go; sessions: Session[] }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const items = useMemo(() => {
    const nav = NAV.map((n) => ({
      group: "Navigation",
      label: n.label,
      hint: "",
      run: () => go(n.view),
    }));
    const actions = [
      { group: "Actions", label: "New session", hint: "", run: () => go("new") },
      { group: "Actions", label: "Open settings & providers", hint: "", run: () => go("settings") },
      { group: "Actions", label: "View run groups", hint: "", run: () => go("run-groups") },
    ];
    const sess = sessions.slice(0, 6).map((s) => ({
      group: "Sessions",
      label: s.title,
      hint: s.status,
      run: () => go("session", s.id),
    }));
    return [...nav, ...actions, ...sess].filter((i) =>
      i.label.toLowerCase().includes(query.toLowerCase()),
    );
  }, [query, go, sessions]);

  const pick = (i: number) => {
    const item = items[i];
    if (item) {
      item.run();
      close();
    }
  };
  let lastGroup = "";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: backdrop click-to-close is supplementary; Escape in the palette input is the keyboard path
    <div
      className="palette-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
    >
      <div className="palette" role="dialog" aria-label="Command palette">
        <div className="palette-input">
          <Search size={16} strokeWidth={1.5} />
          <input
            ref={inputRef}
            value={query}
            placeholder="Search or jump to…"
            aria-label="Command palette search"
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setIndex(Math.min(items.length - 1, index + 1));
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setIndex(Math.max(0, index - 1));
              }
              if (e.key === "Enter") pick(index);
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-list">
          {items.length === 0 && <p className="meta palette-empty">No matches.</p>}
          {items.map((item, i) => {
            const head = item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={item.group + item.label}>
                {head && <div className="palette-group">{head}</div>}
                <button
                  type="button"
                  className={`palette-item ${i === index ? "on" : ""}`}
                  onMouseEnter={() => setIndex(i)}
                  onClick={() => pick(i)}
                >
                  <span>{item.label}</span>
                  {item.hint && <span className="meta">{item.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
