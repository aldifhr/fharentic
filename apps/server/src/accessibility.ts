import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Finding } from "@fharentic/shared/types";
import { chromium, type Page } from "playwright-core";
import { evidenceFinding } from "./domain.js";
import { findChromiumExecutable, validateTargetUrl } from "./real-run.js";

/**
 * Accessibility audit: axe-core (WCAG 2.0/2.1/2.2 A+AA rule tags) injected
 * into each visited state, plus a keyboard Tab walk and accessible-name
 * checks axe cannot do alone. Findings are separated into confirmed
 * (axe violation), advisory (axe incomplete / needs review) and
 * coverage-gap (states or checks that could not run). This is an audit aid,
 * not a WCAG certification.
 */

export interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: { target: string[]; failureSummary?: string }[];
}
export interface AccessibilityReport {
  url: string;
  violations: AxeViolation[];
  incomplete: AxeViolation[];
  keyboard: { tabStops: number; focusVisibleIssues: string[]; trapped: boolean };
  unnamedControls: string[];
  findings: Finding[];
  coverageGaps: string[];
}

const axeSource = (): string => {
  const require = createRequire(import.meta.url);
  return readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");
};

const severityFor = (impact: string | null): Finding["severity"] =>
  impact === "critical"
    ? "critical"
    : impact === "serious"
      ? "high"
      : impact === "moderate"
        ? "medium"
        : "low";

const wcagTags = (tags: string[]): string =>
  tags.filter((t) => t.startsWith("wcag")).join(", ") || "wcag2aa";

/** Map one axe result set to findings (pure; unit-tested). */
export function axeFindings(
  url: string,
  violations: AxeViolation[],
  incomplete: AxeViolation[],
): Finding[] {
  const out: Finding[] = [];
  for (const v of violations) {
    const f = evidenceFinding({
      title: `Accessibility: ${v.help}`,
      severity: severityFor(v.impact),
      area: "Accessibility",
      description: `axe-core rule "${v.id}" (${wcagTags(v.tags)}) failed on ${v.nodes.length} element(s) at ${url}.`,
      repro: `1. Open ${url}.\n2. Run an accessibility audit (axe-core, WCAG 2.2 AA tags).`,
      expected: `${v.help} (${v.helpUrl})`,
      actual: v.nodes
        .slice(0, 3)
        .map(
          (n) =>
            `${n.target.join(" ")}${n.failureSummary ? ` — ${n.failureSummary.split("\n")[0]}` : ""}`,
        )
        .join("; "),
      evidence: `axe-core ${v.id}, impact ${v.impact ?? "unknown"}, ${v.nodes.length} node(s).`,
    });
    f.category = "accessibility-confirmed";
    f.classification = "application";
    f.reproduction = "confirmed";
    out.push(f);
  }
  for (const v of incomplete) {
    const f = evidenceFinding({
      title: `Accessibility (needs review): ${v.help}`,
      severity: "low",
      area: "Accessibility",
      description: `axe-core could not decide rule "${v.id}" (${wcagTags(v.tags)}) at ${url}; a human must review ${v.nodes.length} element(s).`,
      repro: `1. Open ${url}.\n2. Review the flagged elements manually.`,
      expected: v.help,
      actual: "Automated check inconclusive (advisory, not a confirmed violation).",
      evidence: `axe-core incomplete: ${v.id}.`,
    });
    f.category = "accessibility-advisory";
    f.classification = "application";
    f.reproduction = "unconfirmed";
    out.push(f);
  }
  return out;
}

/** Run axe + keyboard/name checks on the page's current state. */
export async function auditPage(
  page: Page,
): Promise<Omit<AccessibilityReport, "url" | "findings"> & { findings: Finding[] }> {
  const url = page.url();
  const coverageGaps: string[] = [];
  let violations: AxeViolation[] = [];
  let incomplete: AxeViolation[] = [];
  try {
    await page.addScriptTag({ content: axeSource() });
    const result = await page.evaluate(async () => {
      const axe = (
        window as unknown as {
          axe: {
            run: (
              ctx: unknown,
              opts: unknown,
            ) => Promise<{ violations: unknown[]; incomplete: unknown[] }>;
          };
        }
      ).axe;
      return axe.run(document, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
      });
    });
    violations = result.violations as AxeViolation[];
    incomplete = result.incomplete as AxeViolation[];
  } catch (e) {
    coverageGaps.push(
      `axe-core could not run at ${url}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`,
    );
  }

  // Keyboard walk: Tab through focusable elements, note invisible focus.
  const keyboard = await page
    .evaluate(() => {
      const focusable = [
        ...document.querySelectorAll(
          "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])",
        ),
      ].filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return (
          r.width > 0 &&
          r.height > 0 &&
          s.visibility !== "hidden" &&
          s.display !== "none" &&
          !(el as HTMLButtonElement).disabled
        );
      });
      return focusable.length;
    })
    .then(async (count) => {
      const issues: string[] = [];
      const seen = new Set<string>();
      let trapped = false;
      const stops = Math.min(count, 30);
      for (let i = 0; i < stops; i++) {
        await page.keyboard.press("Tab");
        const info = await page
          .evaluate(() => {
            const el = document.activeElement;
            if (!el || el === document.body) return null;
            const s = getComputedStyle(el);
            const name =
              el.getAttribute("aria-label") ||
              (el as HTMLInputElement).placeholder ||
              (el.textContent ?? "").trim().slice(0, 40) ||
              el.tagName.toLowerCase();
            return {
              name,
              outline: `${s.outlineStyle} ${s.outlineWidth}`,
              shadow: s.boxShadow,
            };
          })
          .catch(() => null);
        if (!info) break;
        if (seen.has(info.name) && seen.size > 1 && i > seen.size + 2) trapped = true;
        seen.add(info.name);
        if (
          (info.outline.startsWith("none") || info.outline.includes(" 0px")) &&
          (info.shadow === "none" || !info.shadow)
        ) {
          issues.push(`No visible focus indicator on "${info.name}"`);
        }
      }
      return { tabStops: stops, focusVisibleIssues: [...new Set(issues)].slice(0, 5), trapped };
    })
    .catch(() => {
      coverageGaps.push(`keyboard walk could not run at ${url}`);
      return { tabStops: 0, focusVisibleIssues: [] as string[], trapped: false };
    });

  const unnamedControls = await page
    .evaluate(() => {
      const out: string[] = [];
      for (const el of document.querySelectorAll("button, a[href], input, select, textarea")) {
        const input = el as HTMLInputElement;
        if (input.type === "hidden") continue;
        const name =
          el.getAttribute("aria-label")?.trim() ||
          el.getAttribute("aria-labelledby")?.trim() ||
          (input.id
            ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent?.trim()
            : "") ||
          el.closest("label")?.textContent?.trim() ||
          input.placeholder?.trim() ||
          (el.textContent ?? "").trim() ||
          el.getAttribute("title")?.trim() ||
          "";
        if (!name) out.push(el.tagName.toLowerCase() + (input.type ? `[type=${input.type}]` : ""));
      }
      return out.slice(0, 10);
    })
    .catch(() => [] as string[]);

  const findings = axeFindings(url, violations, incomplete);
  for (const issue of keyboard.focusVisibleIssues) {
    const f = evidenceFinding({
      title: `Accessibility: ${issue}`,
      severity: "medium",
      area: "Accessibility",
      description: `Keyboard Tab walk at ${url} reached a control without a visible focus indicator (WCAG 2.4.7 Focus Visible).`,
      repro: `1. Open ${url}.\n2. Press Tab until the control is focused.`,
      expected: "Focused control shows a visible focus indicator.",
      actual: issue,
      evidence: `Keyboard walk: ${keyboard.tabStops} tab stop(s) checked.`,
    });
    f.category = "accessibility-confirmed";
    f.classification = "application";
    f.reproduction = "confirmed";
    findings.push(f);
  }
  if (unnamedControls.length) {
    const f = evidenceFinding({
      title: `Accessibility: ${unnamedControls.length} control(s) without an accessible name`,
      severity: "high",
      area: "Accessibility",
      description: `Controls with no accessible name at ${url}: ${unnamedControls.join(", ")} (WCAG 4.1.2 Name, Role, Value).`,
      repro: `1. Open ${url}.\n2. Inspect the controls with a screen reader or accessibility tree.`,
      expected: "Every control has an accessible name.",
      actual: `Unnamed: ${unnamedControls.join(", ")}`,
      evidence: "Accessible-name scan of button/link/input/select/textarea elements.",
    });
    f.category = "accessibility-confirmed";
    f.classification = "application";
    f.reproduction = "confirmed";
    findings.push(f);
  }
  for (const gap of coverageGaps) {
    const f = evidenceFinding({
      title: "Accessibility coverage gap",
      severity: "low",
      area: "Accessibility",
      description: gap,
      repro: `1. Open ${url}.`,
      expected: "The state can be audited automatically.",
      actual: gap,
      evidence: "Audit runner report.",
    });
    f.category = "accessibility-coverage-gap";
    f.classification = "infrastructure";
    f.reproduction = "unconfirmed";
    findings.push(f);
  }
  return { violations, incomplete, keyboard, unnamedControls, findings, coverageGaps };
}

/** Standalone audit of one URL (brief mode: accessibility). */
export async function auditAccessibilityUrl(targetUrl: string): Promise<AccessibilityReport> {
  const verdict = validateTargetUrl(targetUrl);
  if (!verdict.ok) throw new Error(verdict.reason);
  const executablePath = findChromiumExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : { channel: "chrome" }),
    headless: true,
    args: ["--no-sandbox"],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    page.setDefaultTimeout(5_000);
    await page.goto(verdict.url, { waitUntil: "domcontentloaded", timeout: 15_000 });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
    const report = await auditPage(page);
    return { url: verdict.url, ...report };
  } finally {
    await browser.close().catch(() => undefined);
  }
}
