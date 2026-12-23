import { randomUUID } from "node:crypto";
import type {
  Db,
  Finding,
  Platform,
  Provider,
  Session,
  Step,
  TestCase,
} from "@fharentic/shared/types";

/** Provider as stored server-side: the API key never leaves this process. */
export type StoredProvider = Provider & { apiKey?: string };
export type StoredDb = Omit<Db, "providers"> & { providers: StoredProvider[] };

export const now = () => new Date().toISOString();
export const id = () => randomUUID().slice(0, 8);

export function step(label: string, detail: string, status: Step["status"] = "pending"): Step {
  return { id: id(), label, detail, status, at: status === "done" ? now() : null };
}
export function finding(
  title: string,
  severity: Finding["severity"],
  area: string,
  description: string,
): Finding {
  return {
    id: id(),
    title,
    severity,
    area,
    description,
    repro: "1. Open the area above.\n2. Follow the main flow.\n3. Observe the result.",
    expected: "Behaviour matches the product rule for this area.",
    actual: description,
    evidence: "",
    status: "open",
  };
}
export function testCase(title: string, status: TestCase["status"] = "untested"): TestCase {
  return { id: id(), title, status, note: "" };
}

/** Strip the API key before a provider record reaches the browser. */
export function publicProvider(p: StoredProvider): Provider {
  const { apiKey: _key, ...rest } = p;
  return { ...rest, apiKeySet: Boolean(p.apiKey) };
}

function seedSession(
  title: string,
  prompt: string,
  platform: Platform,
  minsAgo: number,
  findings: Finding[],
  summary: string,
): Session {
  const created = new Date(Date.now() - minsAgo * 60_000).toISOString();
  const labels: [string, string][] = [
    ["Plan the exploration", "Break the prompt into areas to cover and risks to probe."],
    ["Open the target and sign in", "Reach the starting screen and confirm the session state."],
    ["Walk the main flow", "Follow the primary path end to end, noting friction."],
    ["Probe edge cases", "Empty states, invalid input, back navigation, slow responses."],
    ["Compile findings", "Group observations by severity with reproduction notes."],
  ];
  return {
    id: id(),
    title,
    prompt,
    platform,
    mode: "Explore",
    status: "completed",
    simulated: true,
    providerName: "Simulated (built-in)",
    model: "simulated-v1",
    seed: true,
    createdAt: created,
    updatedAt: created,
    durationSec: 240 + findings.length * 35,
    charter: prompt,
    notes: "",
    script: "",
    steps: labels.map(([l, d]) => ({ ...step(l, d, "done"), at: created })),
    testCases: [
      testCase("Main flow completes without error", "pass"),
      testCase("Invalid input shows a clear message", findings.length ? "fail" : "pass"),
      testCase("Empty state offers a next action", "pass"),
      testCase("Back navigation keeps entered data", "blocked"),
    ],
    findings,
    messages: [
      { id: id(), role: "user", text: prompt, at: created },
      { id: id(), role: "agent", text: summary, at: created },
    ],
    summary,
  };
}

/** First-run seed, used only when neither SQLite nor a legacy db.json exists. */
export function seed(): StoredDb {
  return {
    providers: [
      {
        id: "simulated",
        kind: "simulated",
        name: "Simulated (built-in)",
        baseUrl: "",
        model: "simulated-v1",
        command: "",
        apiKeySet: false,
        installed: true,
        builtin: true,
      },
      {
        id: "opencode",
        kind: "cli",
        name: "OpenCode",
        baseUrl: "",
        model: "",
        command: "opencode",
        apiKeySet: false,
        installed: null,
        builtin: true,
      },
      {
        id: "codex",
        kind: "cli",
        name: "Codex",
        baseUrl: "",
        model: "",
        command: "codex",
        apiKeySet: false,
        installed: null,
        builtin: true,
      },
      {
        id: "claude",
        kind: "cli",
        name: "Claude",
        baseUrl: "",
        model: "",
        command: "claude",
        apiKeySet: false,
        installed: null,
        builtin: true,
      },
    ],
    activeProviderId: "simulated",
    sessions: [
      seedSession(
        "Simple POS exploratory testing",
        "Explore the POS checkout flow: add items, apply a discount, pay, and check the receipt.",
        "Web",
        180,
        [
          finding(
            "Discount can be applied twice",
            "high",
            "Checkout",
            "Applying the same voucher code a second time stacks the discount instead of showing an error.",
          ),
          finding(
            "Receipt total ignores tax after refund",
            "medium",
            "Receipt",
            "After a partial refund the reprinted receipt shows the pre-tax total.",
          ),
          finding(
            "Search field loses focus after scan",
            "low",
            "Catalog",
            "After scanning a barcode the focus moves to the body, so the next scan is dropped.",
          ),
        ],
        "Checkout works end to end, but discount stacking is a real money bug. Two smaller issues in receipt and catalog search.",
      ),
      seedSession(
        "Login and password reset sweep",
        "Test sign-in, wrong password handling, and the password reset email flow.",
        "Web",
        1440,
        [
          finding(
            "Reset link stays valid after use",
            "critical",
            "Auth",
            "The same password reset link can be reused within its expiry window.",
          ),
          finding(
            "No rate limit message on lockout",
            "medium",
            "Auth",
            "After repeated failures the form silently stops responding instead of explaining the lockout.",
          ),
        ],
        "Reset link reuse is critical and should block release. Lockout UX needs a clear message.",
      ),
      seedSession(
        "Mobile onboarding first run",
        "Walk the iOS onboarding: welcome, permissions, first project creation.",
        "iOS",
        2880,
        [
          finding(
            "Permission prompt appears before context",
            "medium",
            "Onboarding",
            "The notification permission dialog shows before the app explains why it needs it.",
          ),
        ],
        "Onboarding is short and clear; only the early permission prompt hurts conversion.",
      ),
    ],
    rules: [
      {
        id: id(),
        name: "Never pay with a real card",
        group: "Safety",
        description: "Use test payment methods only, even on staging.",
        enabled: true,
      },
      {
        id: id(),
        name: "Screenshot every failure",
        group: "Evidence",
        description: "Attach a screenshot and the exact steps to each finding.",
        enabled: true,
      },
      {
        id: id(),
        name: "Check empty and error states",
        group: "Coverage",
        description: "Every list and form gets an empty-state and error-state pass.",
        enabled: true,
      },
      {
        id: id(),
        name: "Keyboard-only pass on forms",
        group: "Accessibility",
        description: "Complete each form with keyboard only; focus must stay visible.",
        enabled: false,
      },
    ],
    knowledge: [
      {
        id: id(),
        group: "Product",
        title: "Checkout rules",
        body: "One voucher per order. Tax is calculated after discount.",
      },
      {
        id: id(),
        group: "Product",
        title: "Supported platforms",
        body: "Web first, then iOS and Android. macOS is internal only.",
      },
      {
        id: id(),
        group: "Engineering",
        title: "Test accounts",
        body: "Demo account reference: staging QA user (password in your password manager — never stored here). Never use production data.",
      },
      {
        id: id(),
        group: "Engineering",
        title: "Release checklist",
        body: "Smoke the login, checkout, and report flows before every release.",
      },
    ],
    settings: {
      name: "Aldi",
      email: "aldifahriziilmawan@gmail.com",
      workspace: "faray",
      role: "QA Engineer",
    },
    checklist: {},
  };
}

// --- Simulated run planning -------------------------------------------------
// v1 has no real browser execution yet. A run advances through planned steps
// on a timer and produces findings derived from the prompt keywords. The UI
// labels this honestly as a simulated run.

export function planSteps(prompt: string): Step[] {
  const p = prompt.toLowerCase();
  const areas: [string, string][] = [
    ["Plan the exploration", `Break "${prompt.slice(0, 80)}" into areas, risks, and checks.`],
    ["Open the target", "Reach the starting screen and confirm the initial state."],
  ];
  if (/login|sign|auth|password/.test(p))
    areas.push(["Probe authentication", "Valid and invalid credentials, lockout, reset flow."]);
  if (/checkout|pay|cart|discount|voucher/.test(p))
    areas.push(["Walk the checkout", "Cart, discount, payment, receipt, and refund paths."]);
  if (/form|input|search|filter/.test(p))
    areas.push(["Stress inputs", "Empty, oversized, and malformed input; keyboard-only pass."]);
  areas.push(
    ["Walk the main flow", "Follow the primary path end to end, noting friction."],
    ["Probe edge cases", "Empty states, back navigation, double submits, slow responses."],
    ["Compile findings", "Group observations by severity with reproduction notes."],
  );
  return areas.map(([l, d]) => step(l, d));
}

export function simulatedFindings(prompt: string): Finding[] {
  const p = prompt.toLowerCase();
  const out: Finding[] = [];
  if (/checkout|pay|cart|discount|voucher/.test(p))
    out.push(
      finding(
        "Double submit creates two orders",
        "high",
        "Checkout",
        "Simulated finding: clicking Pay twice quickly submits the order twice. Verify against the real app.",
      ),
    );
  if (/login|sign|auth|password/.test(p))
    out.push(
      finding(
        "Session survives password change",
        "medium",
        "Auth",
        "Simulated finding: other sessions stay signed in after a password change. Verify against the real app.",
      ),
    );
  out.push(
    finding(
      "Empty state has no next action",
      "low",
      "UX",
      "Simulated finding: an empty list shows text but no button to create the first item.",
    ),
  );
  return out;
}
