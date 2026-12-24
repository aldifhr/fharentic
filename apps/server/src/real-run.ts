import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { ConsoleLog, Finding, NetworkLog, Step } from "@fharentic/shared/types";
import { type Browser, chromium, type Locator, type Page } from "playwright-core";
import { evidenceFinding, id, MASKED_VALUE, MAX_PLANNED_STEPS, now, toolStep } from "./domain.js";

/**
 * Real Playwright run: Chromium against the http(s) URL named in the brief,
 * with preview video (WebM), console and network capture, and honest
 * programmed exploration when no LLM plan is available.
 *
 * Safety: only the URL from the brief is opened; file://, URL credentials
 * and cloud-metadata endpoints are rejected (localhost/private targets are
 * allowed only because the brief explicitly named them). Destructive
 * actions (delete/pay/order/logout/…) are never clicked, passwords are
 * typed only when the brief gives explicit credentials (masked in every
 * log), and network capture stores method/url/status/duration only — never
 * headers, bodies or cookies. Video/logs stay in the local data dir.
 */

const MAX_LOG_ENTRIES = 500;
const ACTION_TIMEOUT_MS = 5_000;
const NAV_TIMEOUT_MS = 15_000;
const DEFAULT_TOTAL_TIMEOUT_MS = 300_000;
/** Cap on evidence findings per run so a noisy page cannot flood the report. */
const MAX_EVIDENCE_FINDINGS = 8;
/** Continuation rounds of observe → plan → execute after the first batch. */
const AGENT_ROUNDS = 3;

// --- Brief URL extraction / validation ---------------------------------------

export type BriefUrl =
  { kind: "none" } | { kind: "ok"; url: string } | { kind: "blocked"; reason: string };

const stripTrailingPunctuation = (raw: string): string => {
  let out = raw.replace(/[.,;:!?]+$/, "");
  // Drop a closing bracket only when it has no matching opener in the URL.
  for (const [open, close] of [
    ["(", ")"],
    ["[", "]"],
  ] as const) {
    while (out.endsWith(close) && out.split(close).length > out.split(open).length) {
      out = out.slice(0, -1).replace(/[.,;:!?]+$/, "");
    }
  }
  return out;
};

const isMetadataHost = (hostname: string): boolean => {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return (
    host === "metadata.google.internal" ||
    host === "metadata.google.com" ||
    host.endsWith(".google.internal") ||
    host === "169.254.169.254" ||
    /^169\.254\.\d{1,3}\.\d{1,3}$/.test(host)
  );
};

/** Validate one candidate target URL; localhost/private are allowed (explicit brief). */
export function validateTargetUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: `not a valid URL: ${raw.slice(0, 120)}` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, reason: `only http(s) URLs can be run, got ${parsed.protocol}//` };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "URLs with embedded credentials are rejected" };
  }
  if (isMetadataHost(parsed.hostname)) {
    return { ok: false, reason: "cloud metadata endpoints are rejected" };
  }
  return { ok: true, url: parsed.toString() };
}

/** First http(s) URL in the brief, or a blocked verdict for file:// etc. */
export function extractBriefUrl(brief: string): BriefUrl {
  const match = brief.match(/https?:\/\/[^\s"'<>]+/i);
  if (match) {
    const candidate = stripTrailingPunctuation(match[0]);
    const verdict = validateTargetUrl(candidate);
    return verdict.ok
      ? { kind: "ok", url: verdict.url }
      : { kind: "blocked", reason: verdict.reason };
  }
  if (/\bfile:\/\//i.test(brief)) {
    return { kind: "blocked", reason: "file:// URLs are rejected; give an http(s) URL" };
  }
  return { kind: "none" };
}

/** Explicit credentials from the brief, if any. Password is never persisted. */
export function extractCredentials(brief: string): { email?: string; password?: string } {
  const email = brief.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0];
  const rawPassword = brief.match(
    /(?:password|passwd|kata sandi)\s*(?:is|:|=)\s*["']?([^\s"',;]+)/i,
  )?.[1];
  // A sentence-final "." or "," belongs to the prose, not the password.
  const password = rawPassword?.replace(/[.,;:!?)\]]+$/, "");
  return {
    ...(email ? { email } : {}),
    ...(password && password !== MASKED_VALUE ? { password } : {}),
  };
}

// --- Safe-action planning (pure, unit-tested) --------------------------------

const DESTRUCTIVE =
  /\b(delete|remove|destroy|erase|pay|payment|purchase|buy now|place order|submit order|confirm order|checkout|check out|logout|log out|sign out|unsubscribe|deactivate|close account|cancel (account|subscription|order|membership)|transfer|withdraw|send money|approve payment|submit)\b/i;

/** A click label we must never press during exploration. "Sign In"/"Search" stay allowed. */
export function isDestructiveLabel(label: string): boolean {
  const normalized = label.trim().toLowerCase();
  if (
    /^(sign in|log in|login|search|apply|filter|add to cart|view|open|continue|next|back)$/.test(
      normalized,
    )
  ) {
    return false;
  }
  return DESTRUCTIVE.test(normalized);
}

export interface InventoryElement {
  /** Index in the page-wide interactive-element selector list. */
  index: number;
  kind: "link" | "button" | "input";
  label: string;
  inputType?: string;
  name?: string;
  placeholder?: string;
  href?: string;
}

/** Safe example value for a field, or null to leave it alone. */
export function fieldValueFor(
  el: InventoryElement,
  brief: string,
): { value: string; display: string } | null {
  const haystack = `${el.label} ${el.name ?? ""} ${el.placeholder ?? ""}`.toLowerCase();
  const type = (el.inputType ?? "text").toLowerCase();
  if (type === "password" || /password|kata sandi/.test(haystack)) {
    const { password } = extractCredentials(brief);
    return password ? { value: password, display: MASKED_VALUE } : null;
  }
  if (
    [
      "hidden",
      "checkbox",
      "radio",
      "file",
      "date",
      "time",
      "color",
      "range",
      "submit",
      "button",
      "image",
      "reset",
    ].includes(type)
  ) {
    return null;
  }
  if (/card|cvv|cvc|otp|token|secret|pin\b/.test(haystack)) return null;
  if (type === "email" || /e-?mail/.test(haystack)) {
    return {
      value: extractCredentials(brief).email ?? "qa@example.com",
      display: extractCredentials(brief).email ?? "qa@example.com",
    };
  }
  if (
    type === "search" ||
    /search|filter|cari/.test(haystack) ||
    /^(q|query|keyword)$/.test(el.name ?? "")
  ) {
    const quoted = brief
      .match(/"([^"]{1,60})"|'([^']{1,60})'/)
      ?.slice(1)
      .find(Boolean);
    const value = quoted ?? "test";
    return { value, display: value };
  }
  if (/user ?name/.test(haystack)) return { value: "qa_tester", display: "qa_tester" };
  if (/\bname\b|nama/.test(haystack)) return { value: "QA Tester", display: "QA Tester" };
  if (type === "tel" || /phone|telepon/.test(haystack)) return null;
  if (type === "number" || /qty|quantity|jumlah/.test(haystack))
    return { value: "1", display: "1" };
  if (type === "url" || /website/.test(haystack)) return null;
  if (type === "text" || type === "textarea") {
    // Only fill text fields we can name; anonymous fields stay untouched.
    return el.label.trim() ? { value: "QA test", display: "QA test" } : null;
  }
  return null;
}

/** Buttons/links safe to click: non-destructive, same-origin links only. */
export function selectSafeClicks(
  elements: InventoryElement[],
  targetUrl: string,
  limit = 3,
): InventoryElement[] {
  const origin = new URL(targetUrl).origin;
  const seen = new Set<string>();
  const scored = elements
    .filter((el) => el.kind !== "input" && el.label.trim().length > 0)
    .filter((el) => !isDestructiveLabel(el.label))
    .filter((el) => {
      if (el.kind !== "link" || !el.href) return true;
      try {
        const href = new URL(el.href, targetUrl);
        return (href.protocol === "http:" || href.protocol === "https:") && href.origin === origin;
      } catch {
        return false;
      }
    })
    .map((el) => {
      const label = el.label.toLowerCase();
      let score = el.kind === "button" ? 2 : 0;
      if (
        /sign in|log in|search|apply|filter|add to cart|continue|next|get started|view/.test(label)
      )
        score += 3;
      return { el, score };
    })
    .sort((a, b) => b.score - a.score);
  const out: InventoryElement[] = [];
  for (const { el } of scored) {
    const key = el.label.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(el);
    if (out.length >= limit) break;
  }
  return out;
}

/** True when logs captured inside a step window carry error evidence. */
export function hasProblemEvidence(
  consoleLogs: readonly ConsoleLog[],
  networkLogs: readonly NetworkLog[],
): boolean {
  return (
    consoleLogs.some((l) => l.level === "error") ||
    networkLogs.some((l) => l.status !== null && l.status >= 400)
  );
}

/**
 * Why one planned step is unsafe to execute, or null when it may run.
 * Exported so a run can skip only the unsafe steps instead of the whole plan.
 */
export function plannedStepProblem(s: Step, targetUrl: string, brief: string): string | null {
  const origin = new URL(targetUrl).origin;
  const label = s.action ?? s.label;
  if (s.tool === "click" && isDestructiveLabel(label.replace(/^click\s+/i, ""))) {
    return `planned step "${label}" is destructive`;
  }
  if (s.tool === "navigate" && s.target) {
    const candidate = s.target.startsWith("http") ? s.target : `https://${s.target}`;
    try {
      if (new URL(candidate).origin !== origin) {
        return `planned navigate leaves the target origin: ${s.target}`;
      }
    } catch {
      // Relative/path targets are fine.
    }
  }
  if (
    s.tool === "type" &&
    /password/i.test(`${label} ${s.target ?? ""}`) &&
    !extractCredentials(brief).password
  ) {
    return "planned password typing has no explicit credentials in the brief";
  }
  return null;
}

/**
 * Pre-validate an LLM-planned step list for real execution. Any unsafe step
 * (destructive click, cross-origin navigate, password without explicit
 * credentials) rejects the whole plan so the caller falls back to honest
 * programmed exploration instead of executing half a plan.
 */
export function validatePlannedSteps(
  steps: readonly Step[],
  targetUrl: string,
  brief: string,
): { ok: true } | { ok: false; reason: string } {
  for (const s of steps) {
    const problem = plannedStepProblem(s, targetUrl, brief);
    if (problem) return { ok: false, reason: problem };
  }
  return { ok: true };
}

// --- Chromium discovery --------------------------------------------------------

const CHROMIUM_RELATIVE_PATHS = [
  "chrome-headless-shell-linux64/chrome-headless-shell",
  "chrome-linux/chrome",
  "chrome-linux64/chrome",
  "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
  "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium",
];

/**
 * executablePath discovery: $CHROMIUM_PATH, then the Playwright browser
 * cache (~/.cache/ms-playwright/chromium*), else null (caller tries the
 * "chrome" channel). Pure filesystem probe, no launch.
 */
export function findChromiumExecutable(
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string | null {
  if (env.CHROMIUM_PATH && existsSync(env.CHROMIUM_PATH)) return env.CHROMIUM_PATH;
  const cache = env.PLAYWRIGHT_BROWSERS_PATH ?? join(home, ".cache", "ms-playwright");
  let dirs: string[] = [];
  try {
    dirs = readdirSync(cache)
      .filter((d) => d.startsWith("chromium"))
      .sort()
      .reverse();
  } catch {
    return null;
  }
  for (const dir of dirs) {
    for (const rel of CHROMIUM_RELATIVE_PATHS) {
      const candidate = join(cache, dir, rel);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/** Video file for a session inside the data dir; traversal-proof. */
export function videoFilePath(dataDir: string, sessionId: string): string | null {
  if (!/^[A-Za-z0-9-]+$/.test(sessionId)) return null;
  const dir = resolve(dataDir, "videos");
  const file = resolve(dir, `${sessionId}.webm`);
  return file.startsWith(dir + sep) ? file : null;
}

// --- Real run ------------------------------------------------------------------

interface RealRunSnapshot {
  steps: Step[];
  consoleLogs: ConsoleLog[];
  networkLogs: NetworkLog[];
}
export interface RealRunResult extends RealRunSnapshot {
  status: "completed" | "failed";
  findings: Finding[];
  /** Local filename inside <dataDir>/videos, or null when no video was produced. */
  videoPath: string | null;
  videoDurationSec: number;
  durationSec: number;
  summary: string;
  /** "planned" = LLM steps executed; "programmed" = built-in exploration. */
  execution: "planned" | "programmed";
  loadOk: boolean;
  formSeen: boolean;
  mainContentOk: boolean;
}
export interface RealRunOptions {
  sessionId: string;
  brief: string;
  targetUrl: string;
  /** Data dir; video lands in <dataDir>/videos/<sessionId>.webm (overwritten per run). */
  dataDir: string;
  plannedSteps?: readonly Step[] | null;
  /**
   * Agent loop: after a planned batch, observe the live page and ask for the
   * next batch. Async because it is called from the browser-driving loop.
   */
  planner?: (prompt: string) => Promise<Step[] | null>;
  /** Free-form question to the LLM provider, used by AI assertions. */
  ask?: (prompt: string) => Promise<string>;
  /** Load/save the workspace's saved browser auth state at this path. */
  authStatePath?: string | null;
  /** Preload the saved auth state (false when this run logs in fresh). */
  loadAuthState?: boolean;
  onProgress?: (snapshot: RealRunSnapshot) => Promise<void>;
  totalTimeoutMs?: number;
}

const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/** A planned target that is safe to hand to page.locator() as CSS, or null. */
const selectorForTarget = (target?: string): string | null => {
  if (!target || target.includes("://") || /\s/.test(target)) return null;
  if (/^[#.[]/.test(target)) return target;
  if (/^[a-z][\w-]*(?:\[|#|\.|:)/i.test(target)) return target;
  return null;
};

/** Stable identity of a planned action, for de-duplicating agent rounds. */
const stepSignature = (s: Step): string =>
  `${s.tool ?? "?"}|${(s.action ?? s.label).toLowerCase()}|${(s.target ?? "").toLowerCase()}`;

/** Keep a prose target as display text only; never feed it to a selector. */
const sanitizeTarget = (s: Step): Step =>
  s.target && selectorForTarget(s.target) === null ? { ...s, target: undefined } : s;

const scrubUrl = (raw: string): string => {
  try {
    const url = new URL(raw);
    for (const key of [...url.searchParams.keys()]) {
      if (/token|password|secret|api[-_]?key|auth|session/i.test(key)) {
        url.searchParams.set(key, MASKED_VALUE);
      }
    }
    url.username = "";
    url.password = "";
    return truncate(url.toString(), 500);
  } catch {
    return truncate(raw, 500);
  }
};

interface NetworkMeta {
  resourceType: string;
}

export async function runRealExploration(options: RealRunOptions): Promise<RealRunResult> {
  const { sessionId, brief, targetUrl, dataDir } = options;
  const startedAt = Date.now();
  const offset = () => Date.now() - startedAt;
  const deadline = startedAt + (options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS);
  const password = extractCredentials(brief).password;
  const scrub = (text: string): string =>
    password ? text.split(password).join(MASKED_VALUE) : text;

  const steps: Step[] = [];
  const consoleLogs: ConsoleLog[] = [];
  const networkLogs: NetworkLog[] = [];
  const networkMeta = new Map<string, NetworkMeta>();
  let droppedLogs = 0;
  let loadOk = false;
  let formSeen = false;
  let pageRef: Page | null = null;
  let mainContentOk = false;
  let videoError: string | null = null;

  const plannedCheck = options.plannedSteps?.length
    ? options.plannedSteps.map((s) => ({ step: s, problem: plannedStepProblem(s, targetUrl, brief) }))
    : [];
  const safePlanned = plannedCheck.filter((x) => !x.problem).map((x) => x.step);
  const skippedPlanned = plannedCheck.filter(
    (x): x is { step: Step; problem: string } => Boolean(x.problem),
  );
  const execution: RealRunResult["execution"] = safePlanned.length ? "planned" : "programmed";
  const fallbackNote = !plannedCheck.length
    ? null
    : skippedPlanned.length
      ? `Skipped ${skippedPlanned.length} unsafe planned step(s): ${skippedPlanned
          .map((x) => x.problem)
          .join("; ")}.`
      : null;

  let lastFlush = 0;
  const flush = async (force = false) => {
    if (!options.onProgress) return;
    if (!force && Date.now() - lastFlush < 750) return;
    lastFlush = Date.now();
    await options
      .onProgress({
        steps: structuredClone(steps),
        consoleLogs: structuredClone(consoleLogs),
        networkLogs: structuredClone(networkLogs),
      })
      .catch(() => undefined);
  };

  const pushConsole = (level: string, text: string) => {
    if (consoleLogs.length >= MAX_LOG_ENTRIES) {
      droppedLogs += 1;
      return;
    }
    consoleLogs.push({
      id: id(),
      at: now(),
      level,
      text: truncate(scrub(text), 1_000),
      offsetMs: offset(),
    });
    void flush();
  };
  const pushNetwork = (entry: Omit<NetworkLog, "id" | "at" | "offsetMs">, resourceType: string) => {
    if (networkLogs.length >= MAX_LOG_ENTRIES) {
      droppedLogs += 1;
      return;
    }
    const log: NetworkLog = {
      id: id(),
      at: now(),
      ...entry,
      url: scrubUrl(entry.url),
      offsetMs: Math.max(0, offset() - entry.durationMs),
    };
    networkLogs.push(log);
    networkMeta.set(log.id, { resourceType });
    void flush();
  };

  /** Run one labelled step, recording status/offset/problem from real evidence. */
  const runStep = async (
    action: string,
    tool: Step["tool"],
    detail: string,
    target: string | undefined,
    value: string | undefined,
    fn: () => Promise<string>,
  ): Promise<Step> => {
    const step = toolStep(action, tool ?? "wait", {
      detail,
      ...(target !== undefined ? { target } : {}),
      ...(value !== undefined ? { value } : {}),
      status: "running",
      offsetMs: offset(),
    });
    step.at = now();
    steps.push(step);
    await flush(true);
    const consoleBefore = consoleLogs.length;
    const networkBefore = networkLogs.length;
    try {
      step.result = truncate(scrub(await fn()), 1_000);
      step.status = "done";
    } catch (e) {
      step.status = "failed";
      step.result = truncate(
        scrub(`Failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`),
        1_000,
      );
    }
    step.at = now();
    step.problem =
      step.status === "failed" ||
      hasProblemEvidence(consoleLogs.slice(consoleBefore), networkLogs.slice(networkBefore));
    // Per-step evidence screenshot (the final screenshot step covers the
    // run-level image). Best-effort: a capture failure never fails the step.
    if (tool !== "screenshot" && pageRef) {
      try {
        const shotDir = join(dataDir, "screenshots");
        mkdirSync(shotDir, { recursive: true });
        await pageRef.screenshot({
          path: join(shotDir, `${sessionId}-${step.id}.png`),
          timeout: ACTION_TIMEOUT_MS,
        });
      } catch {
        // Page may be navigating/crashed; evidence is best-effort.
      }
    }
    await flush(true);
    return step;
  };

  const finish = (
    status: RealRunResult["status"],
    videoPath: string | null,
    extra = "",
  ): RealRunResult => {
    const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    const findings = buildFindings({
      steps,
      consoleLogs,
      networkLogs,
      networkMeta,
      targetUrl,
      loadOk,
    });
    const problems = steps.filter((s) => s.problem).length;
    const summary =
      `Real Playwright run (${execution === "planned" ? "planned steps executed" : "programmed exploration"}) ` +
      `against ${targetUrl}: ${steps.length} steps (${problems} with problems), ` +
      `${consoleLogs.length} console entries, ${networkLogs.length} network requests` +
      `${droppedLogs ? ` (${droppedLogs} log entries dropped at the ${MAX_LOG_ENTRIES} cap)` : ""}, ` +
      `${findings.length} finding(s) from captured evidence. ` +
      (videoPath
        ? `Preview video recorded locally (${durationSec}s).`
        : `No preview video: ${videoError ?? "recording unavailable"}.`) +
      (fallbackNote ? ` ${fallbackNote}` : "") +
      (extra ? ` ${extra}` : "");
    return {
      status,
      steps,
      consoleLogs,
      networkLogs,
      findings,
      videoPath,
      videoDurationSec: videoPath ? durationSec : 0,
      durationSec,
      summary,
      execution,
      loadOk,
      formSeen,
      mainContentOk,
    };
  };

  const host = new URL(targetUrl).host;
  const videoDir = join(dataDir, "videos");
  const recordDir = join(videoDir, `.record-${sessionId}`);
  let browser: Browser | null = null;
  let videoPath: string | null = null;

  try {
    mkdirSync(recordDir, { recursive: true });
    const executablePath = findChromiumExecutable();
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : { channel: "chrome" }),
      headless: true,
      args: ["--no-sandbox"],
    });
  } catch (e) {
    videoError = `Chromium launch failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`;
    const step = toolStep(`Open ${host}`, "navigate", {
      detail: `Load ${targetUrl} in Chromium.`,
      target: targetUrl,
      status: "failed",
      offsetMs: offset(),
      problem: true,
      result: videoError,
    });
    step.at = now();
    steps.push(step);
    await flush(true);
    return finish("failed", null);
  }

  try {
    // Reuse the workspace's saved browser session when the brief wants a
    // signed-in area but gives no password to log in with.
    const savedAuth =
      options.authStatePath &&
      options.loadAuthState !== false &&
      existsSync(options.authStatePath)
        ? options.authStatePath
        : undefined;
    // Playwright's storageState carries cookies + localStorage only; some
    // apps (saucedemo) keep the signed-in user in sessionStorage, so carry
    // those entries along in the same file and replay them before scripts.
    let savedSessionStorage: Record<string, Record<string, string>> | null = null;
    if (savedAuth) {
      try {
        const parsed = JSON.parse(readFileSync(savedAuth, "utf8")) as {
          __sessionStorage?: Record<string, Record<string, string>>;
        };
        if (parsed.__sessionStorage) savedSessionStorage = parsed.__sessionStorage;
      } catch {
        savedSessionStorage = null;
      }
    }
    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir: recordDir, size: { width: 1280, height: 720 } },
      ...(savedAuth ? { storageState: savedAuth } : {}),
    });
    const page = await context.newPage();
    pageRef = page;
    if (savedSessionStorage) {
      const entriesByOrigin = savedSessionStorage;
      await context
        .addInitScript((byOrigin: Record<string, Record<string, string>>) => {
          try {
            const entries = byOrigin[window.location.origin];
            if (!entries) return;
            for (const [key, value] of Object.entries(entries)) {
              window.sessionStorage.setItem(key, value);
            }
          } catch {
            // Storage unavailable in this frame; the run continues signed-out.
          }
        }, entriesByOrigin)
        .catch(() => undefined);
    }
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    page.on("console", (msg) => pushConsole(msg.type(), msg.text()));
    page.on("pageerror", (err) => pushConsole("error", `Page error: ${err.message}`));
    page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
    context.on("page", (popup) => {
      if (popup !== page) void popup.close().catch(() => undefined);
    });
    const requestStarts = new Map<object, number>();
    page.on("request", (req) => requestStarts.set(req, Date.now()));
    page.on("response", (res) => {
      const req = res.request();
      const start = requestStarts.get(req) ?? Date.now();
      requestStarts.delete(req);
      pushNetwork(
        {
          method: req.method(),
          url: res.url(),
          status: res.status(),
          durationMs: Math.max(0, Date.now() - start),
        },
        req.resourceType(),
      );
    });
    page.on("requestfailed", (req) => {
      const start = requestStarts.get(req) ?? Date.now();
      requestStarts.delete(req);
      pushNetwork(
        {
          method: req.method(),
          url: req.url(),
          status: null,
          durationMs: Math.max(0, Date.now() - start),
        },
        req.resourceType(),
      );
    });
    // Never let a redirect/click reach metadata or file URLs mid-run.
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      let blocked = false;
      try {
        const parsed = new URL(url);
        blocked =
          (parsed.protocol !== "http:" &&
            parsed.protocol !== "https:" &&
            parsed.protocol !== "data:" &&
            parsed.protocol !== "blob:") ||
          isMetadataHost(parsed.hostname);
      } catch {
        blocked = true;
      }
      if (blocked) await route.abort().catch(() => undefined);
      else await route.continue().catch(() => undefined);
    });

    const inventory = async (): Promise<InventoryElement[]> =>
      page.evaluate(() => {
        const els = [
          ...document.querySelectorAll("a, button, input, textarea, select, [role='button']"),
        ];
        const labelFor = (el: Element): string => {
          const input = el as HTMLInputElement;
          const aria = el.getAttribute("aria-label")?.trim();
          if (aria) return aria;
          if (input.id) {
            const label = document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
            if (label?.textContent?.trim()) return label.textContent.trim();
          }
          const wrapping = el.closest("label")?.textContent?.trim();
          if (wrapping) return wrapping;
          return (
            input.placeholder?.trim() ||
            input.name?.trim() ||
            (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)
          );
        };
        return els.flatMap((el, index) => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          if (
            rect.width === 0 ||
            rect.height === 0 ||
            style.visibility === "hidden" ||
            style.display === "none"
          )
            return [];
          const tag = el.tagName.toLowerCase();
          const input = el as HTMLInputElement;
          if ((el as HTMLButtonElement).disabled) return [];
          return [
            {
              index,
              kind:
                tag === "a"
                  ? ("link" as const)
                  : tag === "input" || tag === "textarea" || tag === "select"
                    ? ("input" as const)
                    : ("button" as const),
              label: labelFor(el),
              ...(tag === "input" ? { inputType: input.type || "text" } : {}),
              ...(tag === "textarea" ? { inputType: "textarea" } : {}),
              ...(input.name ? { name: input.name } : {}),
              ...(input.placeholder ? { placeholder: input.placeholder } : {}),
              ...(tag === "a" ? { href: (el as HTMLAnchorElement).href } : {}),
            },
          ];
        });
      });

    const locatorFor = (el: InventoryElement): Locator =>
      page.locator("a, button, input, textarea, select, [role='button']").nth(el.index);

    const settle = async () => {
      await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
      await page.waitForTimeout(400);
    };

    /** Compact live-page summary fed back to the planner between rounds. */
    const observePage = async (): Promise<string> => {
      const url = page.url();
      const title = await page.title().catch(() => "");
      const text = await page
        .evaluate(() => (document.body?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 1_200))
        .catch(() => "");
      const elements = await page
        .evaluate(() => {
          const out: string[] = [];
          const seen = new Set<string>();
          for (const el of Array.from(
            document.querySelectorAll("button, a, input, select, textarea, [role=button]"),
          )) {
            const e = el as HTMLElement;
            const input = e as HTMLInputElement;
            const label = (
              e.getAttribute("aria-label") ||
              input.placeholder ||
              e.textContent ||
              e.getAttribute("name") ||
              ""
            )
              .trim()
              .replace(/\s+/g, " ")
              .slice(0, 60);
            if (!label || seen.has(label)) continue;
            seen.add(label);
            out.push(`${e.tagName.toLowerCase()}${input.type ? `[${input.type}]` : ""}: ${label}`);
            if (out.length >= 25) break;
          }
          return out;
        })
        .catch(() => [] as string[]);
      return [
        `URL: ${scrubUrl(url)}`,
        title ? `Title: ${title}` : "",
        `Visible text: ${text}`,
        elements.length ? `Interactive elements:\n- ${elements.join("\n- ")}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    };

    const continuePrompt = (round: number, observation: string) => {
      const failed = steps.filter((s) => s.status === "failed").slice(-8);
      return [
        `Charter: ${brief}`,
        "",
        `Continuation round ${round} of a live browser QA run. Steps already executed:`,
        ...steps.map((s) => `- [${s.status}] ${s.label}`),
        ...(failed.length
          ? [
              "",
              "Failed steps (do NOT repeat them; try a different approach):",
              ...failed.map((s) => `- ${s.label}: ${truncate(s.result ?? "failed", 120)}`),
            ]
          : []),
        "",
        "Current page observation:",
        observation,
        "",
        "Return the NEXT 1-5 tooling steps as the same JSON array schema, or [] when the charter is covered.",
        "Assertions must encode the CORRECT expected outcome (from the charter), never describe the current page as-is; if the page contradicts the charter, assert the charter outcome so the failure is recorded as a bug.",
        'Set "target" to a real CSS selector (e.g. "#user-name") or leave it empty; never put prose in "target".',
        "Do not repeat completed steps. Never click destructive actions (pay, place order, delete, logout).",
      ].join("\n");
    };

    // 1. Open the target.
    const openStep = await runStep(
      `Open ${host}`,
      "navigate",
      `Load ${targetUrl} in Chromium (1280x720, video recording).`,
      targetUrl,
      undefined,
      async () => {
        const response = await page.goto(targetUrl, {
          waitUntil: "domcontentloaded",
          timeout: NAV_TIMEOUT_MS,
        });
        await settle();
        const status = response?.status() ?? null;
        loadOk = status !== null && status < 400;
        const title = await page.title().catch(() => "");
        if (!loadOk) throw new Error(`page responded ${status ?? "with no response"}`);
        return `Loaded ${page.url()} (HTTP ${status})${title ? `, title "${truncate(title, 80)}"` : ""}.`;
      },
    );

    if (openStep.status === "done" && Date.now() < deadline) {
      if (execution === "planned" && safePlanned.length) {
        const ctx = {
          brief,
          targetUrl,
          runStep,
          settle,
          deadline,
          markFormSeen: () => {
            formSeen = true;
          },
          markMainOk: (ok: boolean) => {
            mainContentOk = ok;
          },
          ask: options.ask,
        };
        await executePlanned(page, safePlanned, ctx);
        // Agent loop: observe the live page, ask for the next batch, execute.
        // The browser stays open, so login/cart state carries over.
        const seen = new Set(safePlanned.map(stepSignature));
        for (let round = 1; round <= AGENT_ROUNDS && Date.now() < deadline; round++) {
          if (!options.planner) break;
          const observation = await observePage();
          let next: Step[] | null = null;
          // One retry: planner CLIs fail transiently (quota hiccups, slow
          // starts); a single retry keeps a good run from ending early.
          for (let attempt = 0; attempt < 2 && !next?.length && Date.now() < deadline; attempt++) {
            try {
              next = await options.planner(continuePrompt(round, observation));
            } catch {
              next = null;
            }
            if (!next?.length && attempt === 0) {
              await page.waitForTimeout(1_500).catch(() => undefined);
            }
          }
          const safeNext = (next ?? [])
            .filter((s) => !plannedStepProblem(s, targetUrl, brief))
            .map(sanitizeTarget)
            .filter((s) => {
              const signature = stepSignature(s);
              if (seen.has(signature)) return false;
              seen.add(signature);
              return true;
            });
          if (!safeNext.length) break;
          const before = steps.length;
          await executePlanned(page, safeNext, ctx);
          // A round that only failed is a dead end: do not repeat it.
          if (steps.slice(before).every((s) => s.status === "failed")) break;
        }
      } else {
        const elements = await inventory().catch(() => [] as InventoryElement[]);
        formSeen = elements.some((el) => el.kind === "input");
        const inputs = elements.filter((el) => el.kind === "input");
        const fillable = inputs
          .map((el) => ({ el, fill: fieldValueFor(el, brief) }))
          .filter(
            (x): x is { el: InventoryElement; fill: { value: string; display: string } } =>
              x.fill !== null,
          )
          .slice(0, 3);
        for (const { el, fill } of fillable) {
          if (Date.now() >= deadline || steps.length >= 11) break;
          const label = el.label.trim() || el.name || el.inputType || "field";
          await runStep(
            `Type into ${truncate(label, 40)}`,
            "type",
            `Fill the ${label} field with a safe example value.`,
            `${el.inputType ? `input[type=${el.inputType}]` : "input"} (${label} field)`,
            fill.display,
            async () => {
              await locatorFor(el).fill(fill.value, { timeout: ACTION_TIMEOUT_MS });
              return `Field accepted the value${fill.display === MASKED_VALUE ? " (masked)" : ""}.`;
            },
          );
        }
        for (const el of selectSafeClicks(elements, targetUrl, 3)) {
          if (Date.now() >= deadline || steps.length >= 10) break;
          const beforeUrl = page.url();
          await runStep(
            `Click ${truncate(el.label.trim(), 40)}`,
            "click",
            `Press the ${el.label.trim()} ${el.kind} (non-destructive).`,
            `${el.kind} (${el.label.trim()})`,
            undefined,
            async () => {
              await locatorFor(el).click({ timeout: ACTION_TIMEOUT_MS });
              await settle();
              const after = page.url();
              let note =
                after !== beforeUrl
                  ? `Navigated to ${scrubUrl(after)}.`
                  : "Page responded in place.";
              if (new URL(after).origin !== new URL(targetUrl).origin) {
                await page.goBack({ timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
                note += " Left the target origin, went back.";
              }
              return note;
            },
          );
        }
        await runStep(
          "Check that the main content is visible",
          "assert",
          "Heading/main content renders with readable text.",
          "main (Main content)",
          undefined,
          async () => {
            const text = await page.evaluate(() => {
              const main = document.querySelector("main") ?? document.body;
              const heading = document.querySelector("h1")?.textContent?.trim() ?? "";
              return { heading, length: (main?.textContent ?? "").trim().length };
            });
            mainContentOk = text.length > 0;
            if (!mainContentOk) throw new Error("main content is empty");
            return `Main content visible (${text.length} chars)${text.heading ? `, heading "${truncate(text.heading, 80)}"` : ""}.`;
          },
        );
        await runStep(
          "Check that no console or network errors occurred",
          "assert",
          "First-party console errors and 4xx/5xx responses captured so far count as problems; third-party analytics noise does not.",
          "browser (Console + network)",
          undefined,
          async () => {
            const errors = consoleLogs.filter(
              (l) =>
                l.level === "error" &&
                !/^Failed to load resource|Permissions policy violation/.test(l.text),
            ).length;
            const failed = networkLogs.filter((l) => {
              if (l.status === null || l.status < 400) return false;
              try {
                return new URL(l.url).origin === new URL(targetUrl).origin;
              } catch {
                return true;
              }
            }).length;
            if (errors || failed) {
              throw new Error(
                `${errors} console error(s), ${failed} failed network request(s) captured`,
              );
            }
            return "No first-party console errors or failed network requests captured.";
          },
        );
        if (Date.now() < deadline) {
          await runStep(
            "Scroll through the page",
            "scroll",
            "Scroll to the bottom and back to reveal below-the-fold content.",
            "main",
            undefined,
            async () => {
              const height = await page.evaluate(async () => {
                window.scrollTo(0, document.body.scrollHeight);
                await new Promise((r) => setTimeout(r, 350));
                const h = document.body.scrollHeight;
                window.scrollTo(0, 0);
                return h;
              });
              return `Scrolled the full page (${height}px tall) and back to the top.`;
            },
          );
        }
      }
    }

    if (steps.length < 12) {
      await runStep(
        "Take a screenshot",
        "screenshot",
        "Capture the final state as evidence (stored locally with the video).",
        "viewport",
        undefined,
        async () => {
          const shotDir = join(dataDir, "screenshots");
          mkdirSync(shotDir, { recursive: true });
          const shot = join(shotDir, `${sessionId}.png`);
          await page.screenshot({ path: shot, timeout: ACTION_TIMEOUT_MS });
          return `Screenshot captured locally (${statSync(shot).size} bytes, screenshots/${basename(shot)}).`;
        },
      );
    }

    // A successful sign-in is worth reusing next time (cookies/tokens only,
    // stored locally under the gitignored data dir, never exposed via API).
    // Detected structurally (password typed, then a click) so a degenerate
    // planner label cannot suppress the save.
    const passwordTypedAt = steps.findIndex(
      (s) => s.tool === "type" && s.status === "done" && /password/i.test(`${s.label} ${s.target ?? ""}`),
    );
    const signedIn =
      passwordTypedAt >= 0 &&
      steps
        .slice(passwordTypedAt + 1)
        .some((s) => s.tool === "click" && s.status === "done");
    if (options.authStatePath && signedIn) {
      try {
        mkdirSync(dirname(options.authStatePath), { recursive: true });
        await context.storageState({ path: options.authStatePath });
        // sessionStorage is not part of storageState; carry it alongside.
        const sessionEntries = await page
          .evaluate(() => {
            const out: Record<string, string> = {};
            for (let i = 0; i < window.sessionStorage.length; i++) {
              const key = window.sessionStorage.key(i);
              if (key) out[key] = window.sessionStorage.getItem(key) ?? "";
            }
            return out;
          })
          .catch(() => ({} as Record<string, string>));
        if (Object.keys(sessionEntries).length) {
          const raw = JSON.parse(readFileSync(options.authStatePath, "utf8")) as Record<
            string,
            unknown
          >;
          raw.__sessionStorage = { [new URL(page.url()).origin]: sessionEntries };
          writeFileSync(options.authStatePath, JSON.stringify(raw));
        }
      } catch {
        // Best-effort: a failed save must not fail the run.
      }
    }

    const video = page.video();
    await context.close().catch(() => undefined);
    if (video) {
      try {
        const recorded = await video.path();
        const destination = videoFilePath(dataDir, sessionId);
        if (destination && existsSync(recorded)) {
          mkdirSync(videoDir, { recursive: true });
          renameSync(recorded, destination);
          videoPath = basename(destination);
        } else {
          videoError = "recorded video file was not produced";
        }
      } catch (e) {
        videoError = `video finalize failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`;
      }
    } else {
      videoError = "recordVideo is not supported by this Chromium build";
    }
  } catch (e) {
    videoError ??= e instanceof Error ? e.message.split("\n")[0] : String(e);
    if (!steps.length) {
      const step = toolStep(`Open ${host}`, "navigate", {
        detail: `Load ${targetUrl} in Chromium.`,
        target: targetUrl,
        status: "failed",
        offsetMs: offset(),
        problem: true,
        result: `Failed: ${videoError}`,
      });
      step.at = now();
      steps.push(step);
    }
  } finally {
    await browser.close().catch(() => undefined);
    rmSync(recordDir, { recursive: true, force: true });
  }
  await flush(true);
  return finish(loadOk ? "completed" : "failed", videoPath);
}

type RunStepFn = (
  action: string,
  tool: Step["tool"],
  detail: string,
  target: string | undefined,
  value: string | undefined,
  fn: () => Promise<string>,
) => Promise<Step>;

/** Execute a pre-validated LLM plan with safe element mapping. */
async function executePlanned(
  page: Page,
  planned: readonly Step[],
  ctx: {
    brief: string;
    targetUrl: string;
    runStep: RunStepFn;
    settle: () => Promise<void>;
    deadline: number;
    markFormSeen: () => void;
    markMainOk: (ok: boolean) => void;
    ask?: (prompt: string) => Promise<string>;
  },
): Promise<void> {
  const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const nameOf = (label: string, verb: RegExp) => label.replace(verb, "").trim();
  /** Ask the model to judge an assertion from the live page text. */
  const aiJudge = async (
    assertion: string,
  ): Promise<{ ok: boolean; reason: string } | null> => {
    if (!ctx.ask) return null;
    const observed = await page
      .evaluate(() => ({
        url: location.href,
        text: (document.body?.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 2_500),
      }))
      .catch(() => ({ url: page.url(), text: "" }));
    const prompt = [
      "You verify one QA assertion against a live web page. Judge only from the observation.",
      `Assertion: ${assertion}`,
      `URL: ${observed.url}`,
      `Visible text: ${observed.text}`,
      'Reply ONLY with JSON: {"ok": true|false, "reason": "<short reason>"}',
    ].join("\n");
    try {
      const answer = await ctx.ask(prompt);
      const match = answer.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(match ? match[0] : "{}") as { ok?: unknown; reason?: unknown };
      if (typeof parsed.ok !== "boolean") return null;
      return { ok: parsed.ok, reason: String(parsed.reason ?? "") };
    } catch {
      return null;
    }
  };
  for (const plannedStep of planned.slice(0, MAX_PLANNED_STEPS)) {
    if (Date.now() >= ctx.deadline) break;
    const label = plannedStep.label || plannedStep.action || "";
    const detail = plannedStep.detail || label;
    if (plannedStep.tool === "navigate") {
      // Mid-plan navigation/reload (the opening navigation already ran, so
      // landing on the current URL again is a no-op unless a reload is meant).
      const wantsReload = /reload|refresh/i.test(`${label} ${plannedStep.value ?? ""}`);
      const rawTarget = plannedStep.target ?? "";
      let url = ctx.targetUrl;
      try {
        url = rawTarget
          ? new URL(rawTarget.startsWith("http") ? rawTarget : `https://${rawTarget}`, ctx.targetUrl)
              .href
          : ctx.targetUrl;
      } catch {
        url = ctx.targetUrl;
      }
      await ctx.runStep(label, "navigate", detail, plannedStep.target, undefined, async () => {
        if (wantsReload) {
          await page.reload({ waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
          await ctx.settle();
          return `Reloaded ${scrubUrl(page.url())}.`;
        }
        if (page.url() === url) return `Already at ${scrubUrl(url)}.`;
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
        await ctx.settle();
        return `Navigated to ${scrubUrl(page.url())}.`;
      });
      continue;
    }
    // A "check" step phrased as an assertion ("Check that …") is an assert;
    // otherwise it is a checkbox/radio action handled below.
    const effectiveTool =
      plannedStep.tool === "check" && /^check that\b/i.test(label) ? "assert" : plannedStep.tool;
    if (plannedStep.tool === "type") {
      const field = nameOf(label, /^type into\s+/i) || "field";
      const isPassword = /password/i.test(`${label} ${plannedStep.target ?? ""}`);
      const creds = extractCredentials(ctx.brief);
      const value = isPassword
        ? (creds.password ?? "")
        : plannedStep.value && plannedStep.value !== MASKED_VALUE
          ? plannedStep.value
          : /e-?mail/i.test(field)
            ? (creds.email ?? "qa@example.com")
            : "QA test";
      ctx.markFormSeen();
      await ctx.runStep(
        label,
        "type",
        detail,
        plannedStep.target,
        isPassword ? MASKED_VALUE : value,
        async () => {
          const selector = selectorForTarget(plannedStep.target);
          const byLabel = page.getByLabel(new RegExp(escapeRegExp(field), "i")).first();
          const byPlaceholder = page.getByPlaceholder(new RegExp(escapeRegExp(field), "i")).first();
          // Semantic attribute match on the human field name (name/id/placeholder).
          const safeField = field.replace(/["\\]/g, "");
          const byAttribute = safeField
            ? page
                .locator(
                  `input[name*="${safeField}" i], input[id*="${safeField}" i], input[placeholder*="${safeField}" i], textarea[name*="${safeField}" i]`,
                )
                .first()
            : byPlaceholder;
          // Structural fallback when labels do not match: field type/semantics.
          const byStructure = isPassword
            ? page.locator('input[type="password"]').first()
            : /e-?mail/i.test(field)
              ? page
                  .locator('input[type="email"], input[autocomplete="email"], input[name*="email" i]')
                  .first()
              : /user|login/i.test(field)
                ? page.locator('input[autocomplete="username"], input[name*="user" i]').first()
                : page.locator('input[type="text"], input:not([type]), textarea').first();
          const locator = selector
            ? page.locator(selector).first()
            : (await byLabel.count())
              ? byLabel
              : (await byPlaceholder.count())
                ? byPlaceholder
                : (await byAttribute.count())
                  ? byAttribute
                  : byStructure;
          const box = await locator.boundingBox().catch(() => null);
          await locator.fill(value, { timeout: ACTION_TIMEOUT_MS });
          return box
            ? `Field accepted the value (at ${Math.round(box.x)},${Math.round(box.y)}).`
            : "Field accepted the value.";
        },
      );
    } else if (plannedStep.tool === "click") {
      const name = nameOf(label, /^click\s+/i) || label;
      await ctx.runStep(label, "click", detail, plannedStep.target, undefined, async () => {
        const selector = selectorForTarget(plannedStep.target);
        // Resolve the human description the Mo way: role + accessible name,
        // then visible text, then the page's primary submit control.
        const locator = selector
          ? page.locator(selector).first()
          : await (async () => {
              const button = page
                .getByRole("button", { name: new RegExp(escapeRegExp(name), "i") })
                .first();
              if (await button.count()) return button;
              const link = page
                .getByRole("link", { name: new RegExp(escapeRegExp(name), "i") })
                .first();
              if (await link.count()) return link;
              const byText = page.getByText(new RegExp(escapeRegExp(name), "i")).first();
              if (await byText.count()) return byText;
              return page.locator('button[type="submit"], input[type="submit"]').first();
            })();
        const box = await locator.boundingBox().catch(() => null);
        if (/^hover\b/i.test(label)) {
          await locator.hover({ timeout: ACTION_TIMEOUT_MS });
          await ctx.settle();
          return `Hovered; now at ${page.url()}${box ? ` (target at ${Math.round(box.x)},${Math.round(box.y)})` : ""}.`;
        }
        await locator.click({ timeout: ACTION_TIMEOUT_MS });
        await ctx.settle();
        if (new URL(page.url()).origin !== new URL(ctx.targetUrl).origin) {
          await page.goBack({ timeout: ACTION_TIMEOUT_MS }).catch(() => undefined);
          return "Left the target origin, went back.";
        }
        return `Clicked; now at ${page.url()}${box ? ` (target at ${Math.round(box.x)},${Math.round(box.y)})` : ""}.`;
      });
    } else if (effectiveTool === "assert") {
      const expectedRaw = (plannedStep.value ?? "").trim();
      const aiStatement = /^ai:\s*/i.test(expectedRaw)
        ? expectedRaw.replace(/^ai:\s*/i, "").trim()
        : "";
      if (aiStatement) {
        await ctx.runStep(label, "assert", detail, plannedStep.target, undefined, async () => {
          const ai = await aiJudge(aiStatement);
          if (!ai) throw new Error("AI assertion unavailable (no judge configured)");
          if (!ai.ok) throw new Error(`AI check failed: ${ai.reason}`);
          return `AI check passed: ${ai.reason}`;
        });
      } else
      await ctx.runStep(label, "assert", detail, plannedStep.target, undefined, async () => {
        const selector = selectorForTarget(plannedStep.target);
        const expected = (plannedStep.value ?? "").trim();
        if (selector) {
          const locator = page.locator(selector).first();
          const count = await locator.count();
          const wantAbsent = /absent|not visible|hidden|missing/i.test(expected);
          if (wantAbsent) {
            if (count) throw new Error(`${selector} should be absent but is present`);
            return "Selector is absent as expected.";
          }
          if (!count) {
            const ai = await aiJudge(`${label}. Expected ${selector} to be present.`);
            if (ai?.ok) return `AI check passed: ${ai.reason}`;
            throw new Error(ai ? `AI check failed: ${ai.reason}` : `${selector} was not found`);
          }
          await locator.waitFor({ state: "visible", timeout: ACTION_TIMEOUT_MS });
          const stateWord =
            !expected || /^(visible|present|exists|shown|displayed)$/i.test(expected);
          if (!stateWord) {
            // A non-state value is the expected text of the element.
            const actual = ((await locator.innerText().catch(() => "")) || "").trim();
            if (!actual.toLowerCase().includes(expected.toLowerCase())) {
              const ai = await aiJudge(
                `${label}. Expected ${selector} to contain "${expected}"; it shows "${actual}".`,
              );
              if (ai?.ok) return `AI check passed: ${ai.reason}`;
              throw new Error(
                ai
                  ? `AI check failed: ${ai.reason}`
                  : `expected "${truncate(expected, 60)}" in ${selector}, got "${truncate(actual, 60)}"`,
              );
            }
            return `Selector text contains "${truncate(expected, 60)}".`;
          }
          return "Selector is visible.";
        }
        const body = await page.evaluate(() => (document.body?.textContent ?? "").trim());
        ctx.markMainOk(body.length > 0);
        const wanted = (plannedStep.target ?? "").replace(/^main\s*\(|\)$/gi, "").trim();
        if (wanted && wanted.length > 2 && !body.toLowerCase().includes(wanted.toLowerCase())) {
          const ai = await aiJudge(`${label}. Expected the page to show: ${wanted}`);
          if (ai?.ok) return `AI check passed: ${ai.reason}`;
          throw new Error(
            ai
              ? `AI check failed: ${ai.reason}`
              : `"${truncate(wanted, 60)}" was not found in the page text`,
          );
        }
        if (!body) throw new Error("page body is empty");
        return "Check passed against the live page text.";
      });
    } else if (plannedStep.tool === "select") {
      const name = nameOf(label, /^(select|choose)\s+/i) || label;
      await ctx.runStep(label, "select", detail, plannedStep.target, plannedStep.value, async () => {
        const selector = selectorForTarget(plannedStep.target);
        const locator = selector
          ? page.locator(selector).first()
          : await (async () => {
              const byLabel = page.getByLabel(new RegExp(escapeRegExp(name), "i")).first();
              if (await byLabel.count()) return byLabel;
              return page.locator("select").first();
            })();
        const option = (plannedStep.value ?? "").trim();
        if (!option) throw new Error("no option value planned for select");
        try {
          await locator.selectOption({ label: option }, { timeout: ACTION_TIMEOUT_MS });
        } catch {
          await locator.selectOption(option, { timeout: ACTION_TIMEOUT_MS });
        }
        return `Selected "${truncate(option, 60)}".`;
      });
    } else if (effectiveTool === "check") {
      const name = nameOf(label, /^(check|tick|uncheck)\s+/i) || label;
      const uncheck = /uncheck|^un/i.test(label) || /uncheck|off|false/i.test(plannedStep.value ?? "");
      await ctx.runStep(label, "check", detail, plannedStep.target, plannedStep.value, async () => {
        const selector = selectorForTarget(plannedStep.target);
        const locator = selector
          ? page.locator(selector).first()
          : await (async () => {
              const byLabel = page.getByLabel(new RegExp(escapeRegExp(name), "i")).first();
              if (await byLabel.count()) return byLabel;
              return page.getByRole("checkbox", { name: new RegExp(escapeRegExp(name), "i") }).first();
            })();
        if (uncheck) await locator.uncheck({ timeout: ACTION_TIMEOUT_MS });
        else await locator.check({ timeout: ACTION_TIMEOUT_MS });
        return uncheck ? "Unchecked." : "Checked.";
      });
    } else if (plannedStep.tool === "scroll") {
      await ctx.runStep(label, "scroll", detail, plannedStep.target, undefined, async () => {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.waitForTimeout(350);
        await page.evaluate(() => window.scrollTo(0, 0));
        return "Scrolled to the bottom and back.";
      });
    } else if (plannedStep.tool === "wait") {
      await ctx.runStep(label, "wait", detail, plannedStep.target, plannedStep.value, async () => {
        if (/reload|refresh/i.test(`${label} ${plannedStep.value ?? ""}`)) {
          await page.reload({ waitUntil: "domcontentloaded", timeout: NAV_TIMEOUT_MS });
          await ctx.settle();
          return `Reloaded ${scrubUrl(page.url())}.`;
        }
        await ctx.settle();
        return "Page settled.";
      });
    }
    // screenshot planned steps: the final screenshot step covers evidence.
  }
}

/** Findings from captured evidence only — never invented. */
function buildFindings(input: {
  steps: Step[];
  consoleLogs: ConsoleLog[];
  networkLogs: NetworkLog[];
  networkMeta: Map<string, NetworkMeta>;
  targetUrl: string;
  loadOk: boolean;
}): Finding[] {
  const { steps, consoleLogs, networkLogs, networkMeta, targetUrl, loadOk } = input;
  const repro = steps.map((s, i) => `${i + 1}. ${s.action ?? s.label}`).join("\n");
  const targetOrigin = (() => {
    try {
      return new URL(targetUrl).origin;
    } catch {
      return "";
    }
  })();
  const isThirdParty = (url: string) => {
    if (!targetOrigin) return false;
    try {
      return new URL(url).origin !== targetOrigin;
    } catch {
      return false;
    }
  };
  const findings: Finding[] = [];
  const open = steps.find((s) => s.tool === "navigate");
  if (!loadOk && open) {
    findings.push(
      evidenceFinding({
        title: "Target page failed to load",
        severity: "high",
        area: "Navigation",
        description: `Opening ${targetUrl} did not produce a successful page load.`,
        repro,
        expected: "The page loads with an HTTP status below 400.",
        actual: open.result ?? "Navigation failed.",
        evidence: `Step "${open.label}" at offset ${open.offsetMs ?? 0}ms of the preview video.`,
      }),
    );
  }
  const seenConsole = new Set<string>();
  for (const log of consoleLogs) {
    if (log.level !== "error" || seenConsole.has(log.text) || findings.length >= MAX_EVIDENCE_FINDINGS) continue;
    seenConsole.add(log.text);
    if (/^Failed to load resource|Permissions policy violation/.test(log.text)) continue; // browser/network noise
    findings.push(
      evidenceFinding({
        title: `Console error: ${truncate(log.text, 80)}`,
        severity: log.text.startsWith("Page error:") ? "high" : "medium",
        area: "Console",
        description: "The page logged a console error during the real run.",
        repro,
        expected: "No console errors during the main flow.",
        actual: log.text,
        evidence: `Console entry at offset ${log.offsetMs}ms of the preview video.`,
      }),
    );
    if (seenConsole.size >= 3) break;
  }
  const seenNetwork = new Set<string>();
  for (const log of networkLogs) {
    if (log.status === null || log.status < 400 || findings.length >= MAX_EVIDENCE_FINDINGS) continue;
    let path = log.url;
    try {
      path = new URL(log.url).pathname;
    } catch {
      // keep raw
    }
    if (path.endsWith("/favicon.ico")) continue;
    const resource = networkMeta.get(log.id)?.resourceType ?? "";
    if (log.status < 500 && !["document", "xhr", "fetch", "script"].includes(resource)) continue;
    const key = `${log.method} ${path} ${log.status}`;
    if (seenNetwork.has(key)) continue;
    seenNetwork.add(key);
    const thirdParty = isThirdParty(log.url);
    const created = evidenceFinding({
      title: `${thirdParty ? "Third-party: " : ""}${log.method} ${truncate(path, 80)} returned ${log.status}`,
      severity: thirdParty ? "low" : log.status >= 500 ? "high" : "medium",
      area: thirdParty ? "Third-party" : "Network",
      description: thirdParty
        ? `A third-party ${resource || "network"} request (outside ${targetOrigin}) failed during the real run.`
        : `A ${resource || "network"} request failed during the real run.`,
      repro,
      expected: "Requests in the main flow succeed (status below 400).",
      actual: `${log.method} ${log.url} → ${log.status} in ${log.durationMs}ms.`,
      evidence: `Network entry at offset ${log.offsetMs}ms of the preview video.`,
    });
    if (thirdParty) created.classification = "infrastructure";
    findings.push(created);
    if (seenNetwork.size >= 3) break;
  }
  // Failed checks become findings, de-duplicated by title similarity so one
  // root cause (e.g. "cart not empty after reset" asserted three ways)
  // files one bug, not three.
  const titleTokens = (title: string) =>
    new Set(
      title
        .toLowerCase()
        .replace(/^(check failed:|check that|assert|verify)\s+/i, "")
        .replace(/[^a-z0-9 ]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 2 && !["the", "that", "with", "after", "both", "from"].includes(w)),
    );
  const assertTokenSets: Set<string>[] = [];
  for (const step of steps) {
    if (step.status !== "failed" || step.tool !== "assert" || findings.length >= MAX_EVIDENCE_FINDINGS) continue;
    if (/no console or network errors/.test(step.label)) continue; // covered above
    const tokens = titleTokens(step.label.replace(/^Check that\s+/i, ""));
    const duplicate = assertTokenSets.some((seenSet) => {
      const intersection = [...tokens].filter((t) => seenSet.has(t)).length;
      const union = new Set([...tokens, ...seenSet]).size;
      return union > 0 && intersection / union >= 0.35;
    });
    if (duplicate) continue;
    assertTokenSets.push(tokens);
    findings.push(
      evidenceFinding({
        title: `Check failed: ${truncate(step.label.replace(/^Check that\s+/i, ""), 80)}`,
        severity: "medium",
        area: "Assertions",
        description: "A planned check did not hold on the live page.",
        repro,
        expected: step.detail,
        actual: step.result ?? "Check failed.",
        evidence: `Step at offset ${step.offsetMs ?? 0}ms of the preview video.`,
      }),
    );
  }
  return findings;
}
