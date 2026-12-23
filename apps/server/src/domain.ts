import { randomUUID } from "node:crypto";
import type {
  Db,
  Finding,
  Platform,
  Provider,
  Session,
  Step,
  StepTool,
  TestCase,
  TestCaseKind,
} from "@fharentic/shared/types";
import { classifyFinding } from "./analysis.js";

/** Provider as stored server-side: the API key never leaves this process. */
export type StoredProvider = Provider & { apiKey?: string };
/** Session as stored: videoPath is a local filename, stripped before the API. */
export type StoredSession = Session & { videoPath?: string | null };
export type StoredDb = Omit<Db, "providers" | "sessions"> & {
  providers: StoredProvider[];
  sessions: StoredSession[];
};

export const now = () => new Date().toISOString();
export const id = () => randomUUID();
/** Upper bound on steps a planner may return; the run executes at most this many. */
export const MAX_PLANNED_STEPS = 10;

/** Mask shown/stored instead of any sensitive typed value. Never store the real one. */
export const MASKED_VALUE = "••••••••";

const SENSITIVE_STEP = /password|passwd|secret|token|api[ -]?key|card|cvv|cvc|\bpin\b|otp/i;

/**
 * The value that may be persisted/shown for a step: sensitive fields
 * (password, token, card, …) are always masked, whatever the caller set.
 */
export function maskedStepValue(
  s: Pick<Step, "label" | "action" | "target" | "value">,
): string | undefined {
  if (s.value === undefined) return undefined;
  const haystack = `${s.action ?? ""} ${s.label} ${s.target ?? ""}`;
  return SENSITIVE_STEP.test(haystack) ? MASKED_VALUE : s.value;
}

export function step(label: string, detail: string, status: Step["status"] = "pending"): Step {
  return { id: id(), label, detail, status, at: status === "done" ? now() : null, action: label };
}

export interface ToolStepOptions {
  detail: string;
  target?: string;
  value?: string;
  status?: Step["status"];
  result?: string;
  offsetMs?: number;
  problem?: boolean;
}

/**
 * One explicit agent tooling step, labelled the way the timeline reads:
 * "Open simple-pos-pwdk.netlify.app", "Type into Email", "Click Sign In",
 * "Check that the dashboard is visible". `label` mirrors `action`.
 */
export function toolStep(action: string, tool: StepTool, options: ToolStepOptions): Step {
  const status = options.status ?? "pending";
  const base: Step = {
    id: id(),
    label: action,
    detail: options.detail,
    status,
    at: status === "done" || status === "failed" ? now() : null,
    action,
    tool,
    ...(options.target !== undefined ? { target: options.target } : {}),
    ...(options.value !== undefined ? { value: options.value } : {}),
    ...(options.result !== undefined ? { result: options.result } : {}),
    ...(options.offsetMs !== undefined ? { offsetMs: options.offsetMs } : {}),
    ...(options.problem !== undefined ? { problem: options.problem } : {}),
  };
  const value = maskedStepValue(base);
  return value === undefined ? base : { ...base, value };
}

/** Honest v1 observation for a finished simulated step (no real browser yet). */
export function simulatedStepResult(
  s: Pick<Step, "tool" | "target" | "value" | "label" | "action">,
): string {
  switch (s.tool) {
    case "navigate":
      return `Simulated: page loaded at ${s.target ?? "the target"}.`;
    case "type":
      return maskedStepValue(s) === MASKED_VALUE
        ? "Simulated: element found and value accepted (masked)."
        : "Simulated: element found and value accepted.";
    case "click":
      return "Simulated: element found and clicked; the page responded.";
    case "assert":
      return "Simulated: check passed.";
    case "wait":
      return "Simulated: waited until the page settled.";
    case "scroll":
      return "Simulated: scrolled; more content became visible.";
    case "screenshot":
      return "Simulated: screenshot captured (no real browser in v1).";
    case "select":
      return "Simulated: option selected.";
    case "check":
      return "Simulated: checkbox toggled.";
    default:
      return "Simulated: step completed.";
  }
}
export function finding(
  title: string,
  severity: Finding["severity"],
  area: string,
  description: string,
): Finding {
  const base = {
    id: id(),
    title,
    severity,
    area,
    description,
    repro: "1. Open the area above.\n2. Follow the main flow.\n3. Observe the result.",
    expected: "Behaviour matches the product rule for this area.",
    actual: description,
    evidence: "",
    status: "open" as const,
  };
  return { ...base, classification: classifyFinding(base), reproduction: "unconfirmed" };
}
/** Finding from real-run evidence, with explicit repro/expected/actual/evidence. */
export function evidenceFinding(input: {
  title: string;
  severity: Finding["severity"];
  area: string;
  description: string;
  repro: string;
  expected: string;
  actual: string;
  evidence: string;
}): Finding {
  return {
    id: id(),
    ...input,
    status: "open",
    classification: classifyFinding(input),
    reproduction: "unconfirmed",
  };
}
export function testCase(
  title: string,
  status: TestCase["status"] = "untested",
  linkedFindingIds: string[] = [],
  kind: TestCaseKind = "generic",
): TestCase {
  return { id: id(), title, status, note: "", linkedFindingIds, kind };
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
  planned: Step[],
): Session {
  const created = new Date(Date.now() - minsAgo * 60_000).toISOString();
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
    workspace: "my-workspace",
    createdAt: created,
    updatedAt: created,
    durationSec: 240 + findings.length * 35,
    charter: prompt,
    notes: "",
    script: "",
    steps: planned.map((s) => ({
      ...s,
      status: "done" as const,
      at: created,
      result: s.result ?? simulatedStepResult(s),
    })),
    testCases: [
      testCase("Main flow completes without error", "pass", [], "main-flow"),
      // The failing case links to the seed finding that explains it.
      testCase(
        "Invalid input shows a clear message",
        findings.length ? "fail" : "pass",
        findings[0] ? [findings[0].id] : [],
        "invalid-input",
      ),
      testCase("Empty state offers a next action", "pass", [], "empty-state"),
      testCase("Back navigation keeps entered data", "blocked", [], "generic"),
    ],
    findings,
    messages: [
      { id: id(), role: "user", text: prompt, at: created },
      { id: id(), role: "agent", text: summary, at: created },
    ],
    summary,
    runMode: "simulated",
    video: null,
    consoleLogs: [],
    networkLogs: [],
  };
}

const posSeedSteps = (): Step[] => [
  toolStep("Open simple-pos-pwdk.netlify.app", "navigate", {
    detail: "Load the POS catalog and wait for the product grid.",
    target: "simple-pos-pwdk.netlify.app",
  }),
  {
    ...step(
      "Investigator agent Exploring cart and checkout",
      "Subagent pass over cart totals, discount stacking, and receipt math.",
    ),
    target: "cart and checkout",
    result: "Simulated: investigator reported discount and receipt observations.",
  },
  toolStep("Click Add to Cart", "click", {
    detail: "Add the first catalog item to the cart.",
    target: "button (Add to Cart, first product)",
  }),
  toolStep("Type into Voucher Code", "type", {
    detail: "Enter a discount voucher code.",
    target: "input[name=voucher] (Voucher Code field)",
    value: "QA10",
  }),
  toolStep("Click Apply Voucher", "click", {
    detail: "Apply the voucher and watch the total.",
    target: "button (Apply Voucher)",
  }),
  toolStep("Check that the discount is applied", "assert", {
    detail: "The cart total drops by the voucher amount exactly once.",
    target: "cart summary (Discount row)",
  }),
  toolStep("Click Checkout", "click", {
    detail: "Move from cart to payment.",
    target: "button (Checkout)",
  }),
  toolStep("Click Pay Now", "click", {
    detail: "Pay with a test payment method.",
    target: "button (Pay Now)",
  }),
  toolStep("Check that the receipt is shown", "assert", {
    detail: "Receipt total matches the discounted, taxed amount.",
    target: "receipt (Total row)",
  }),
  toolStep("Take a screenshot", "screenshot", {
    detail: "Capture the receipt as evidence.",
    target: "viewport",
  }),
];

const loginSeedSteps = (): Step[] => [
  toolStep("Open /login", "navigate", {
    detail: "Load the sign-in page and wait for the form.",
    target: "/login",
  }),
  toolStep("Type into Email", "type", {
    detail: "Enter the QA test account email.",
    target: "input[type=email] (Email field)",
    value: "qa@example.com",
  }),
  toolStep("Type into Password", "type", {
    detail: "Enter a wrong password first to probe the error path.",
    target: "input[type=password] (Password field)",
    value: MASKED_VALUE,
  }),
  toolStep("Click Sign In", "click", {
    detail: "Submit the sign-in form.",
    target: "button[type=submit] (Sign In button)",
  }),
  toolStep("Check that an error message is shown", "assert", {
    detail: "Wrong credentials produce a clear, non-enumerating error.",
    target: "form (Error message)",
  }),
  toolStep("Click Forgot Password", "click", {
    detail: "Start the password reset flow.",
    target: "a (Forgot Password link)",
  }),
  toolStep("Type into Email", "type", {
    detail: "Enter the account email for the reset link.",
    target: "input[type=email] (Email field)",
    value: "qa@example.com",
  }),
  toolStep("Click Send Reset Link", "click", {
    detail: "Request the reset email.",
    target: "button[type=submit] (Send Reset Link button)",
  }),
  toolStep("Check that a reset confirmation is shown", "assert", {
    detail: "The page confirms the reset email was sent.",
    target: "main (Confirmation message)",
  }),
  toolStep("Take a screenshot", "screenshot", {
    detail: "Capture the confirmation as evidence.",
    target: "viewport",
  }),
];

const onboardingSeedSteps = (): Step[] => [
  toolStep("Open the app", "navigate", {
    detail: "First launch on iOS, fresh install state.",
    target: "iOS app (first launch)",
  }),
  toolStep("Click Get Started", "click", {
    detail: "Leave the welcome screen.",
    target: "button (Get Started)",
  }),
  toolStep("Click Continue", "click", {
    detail: "Advance through onboarding.",
    target: "button (Continue)",
  }),
  toolStep("Check that the permission prompt is explained", "assert", {
    detail: "The app explains notifications before the system prompt.",
    target: "dialog (Notification permission)",
  }),
  toolStep("Click Allow", "click", {
    detail: "Answer the system permission prompt.",
    target: "button (Allow)",
  }),
  toolStep("Type into Project Name", "type", {
    detail: "Name the first project.",
    target: "input[name=project] (Project Name field)",
    value: "QA Demo",
  }),
  toolStep("Click Create Project", "click", {
    detail: "Create the first project.",
    target: "button (Create Project)",
  }),
  toolStep("Check that the project home is visible", "assert", {
    detail: "Onboarding lands on the new project.",
    target: "main (Project home)",
  }),
  toolStep("Take a screenshot", "screenshot", {
    detail: "Capture the project home as evidence.",
    target: "viewport",
  }),
];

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
        posSeedSteps(),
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
        loginSeedSteps(),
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
        onboardingSeedSteps(),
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
      name: "Your name",
      email: "you@example.com",
      workspace: "my-workspace",
      role: "QA Engineer",
      workspaces: ["my-workspace"],
    },
    checklist: {},
    testRuns: [],
    schedules: [],
    quarantinedTestIds: [],
  };
}

// --- Simulated run planning -------------------------------------------------
// v1 has no real browser execution yet. A run advances through planned steps
// on a timer and produces findings derived from the prompt keywords. The UI
// labels this honestly as a simulated run.

/** Host/path named in the brief, e.g. "simple-pos-pwdk.netlify.app" or "/login". */
function briefTarget(prompt: string): { hostPath?: string; path?: string } {
  const url = prompt.match(/https?:\/\/[^\s)"'<>]+/i)?.[0].replace(/[.,;:!?)\]]+$/, "");
  if (url) {
    try {
      const parsed = new URL(url);
      return { hostPath: parsed.host + (parsed.pathname === "/" ? "" : parsed.pathname) };
    } catch {
      // fall through to the bare-domain / path patterns
    }
  }
  const bare = prompt
    .match(
      /(?<![\w@.-])(?:[a-z0-9-]+\.)+(?:app|com|net|org|io|dev|id|co|site|online)(?:\/[^\s)"'<>]*)?/i,
    )?.[0]
    .replace(/[.,;:!?)\]]+$/, "");
  if (bare) return { hostPath: bare };
  const path = prompt.match(/(?:^|\s)(\/[a-z0-9][\w\-/]*)/i)?.[1];
  return path ? { path } : {};
}

const screenshotStep = (): Step =>
  toolStep("Take a screenshot", "screenshot", {
    detail: "Capture the final state as evidence.",
    target: "viewport",
  });
const scrollStep = (where: string): Step =>
  toolStep(`Scroll through ${where}`, "scroll", {
    detail: "Scroll to reveal content below the fold and check it renders.",
    target: "main",
  });

/**
 * Plan a simulated run as explicit agent tooling steps derived from the
 * brief, labelled like a real agent timeline: "Open <host/path>",
 * "Type into Email", "Click Sign In", "Check that …". Always starts with
 * Open, ends with a screenshot, 6-10 steps. Sensitive values are masked.
 */
export function planSteps(prompt: string): Step[] {
  const p = prompt.toLowerCase();
  const { hostPath, path } = briefTarget(prompt);
  const hasAuth = /\b(login|log in|sign[ -]?in|sign[ -]?up|auth|password|credentials?)\b/.test(p);
  const hasCheckout = /checkout|pay|cart|discount|voucher|promo|coupon|order/.test(p);
  const hasSearch = /search|filter/.test(p);
  const hasForm = /form|input|register/.test(p);

  const openTarget = hasAuth
    ? hostPath
      ? hostPath.includes("/")
        ? hostPath
        : `${hostPath}/login`
      : "/login"
    : (hostPath ?? path ?? "the app");
  const steps: Step[] = [
    toolStep(`Open ${openTarget}`, "navigate", {
      detail: `Load the starting page for: "${prompt.slice(0, 80)}"`,
      target: openTarget === "the app" ? "/" : openTarget,
    }),
  ];
  const compact = [hasAuth, hasCheckout, hasSearch || hasForm].filter(Boolean).length > 1;

  if (hasAuth) {
    if (/sign[ -]?up|register/.test(p)) {
      steps.push(
        toolStep("Type into Name", "type", {
          detail: "Enter a test account name.",
          target: "input[name=name] (Name field)",
          value: "QA Tester",
        }),
      );
    }
    steps.push(
      toolStep("Type into Email", "type", {
        detail: "Enter the QA test account email.",
        target: "input[type=email] (Email field)",
        value: "qa@example.com",
      }),
      toolStep("Type into Password", "type", {
        detail: "Enter the test account password (never stored in plain text).",
        target: "input[type=password] (Password field)",
        value: MASKED_VALUE,
      }),
      toolStep(/sign[ -]?up|register/.test(p) ? "Click Sign Up" : "Click Sign In", "click", {
        detail: "Submit the form.",
        target: "button[type=submit] (Sign In button)",
      }),
    );
    if (!compact) {
      steps.push(
        toolStep("Wait for the dashboard to load", "wait", {
          detail: "Wait for navigation and the first data load to settle.",
          target: "main (Dashboard)",
        }),
      );
    }
    steps.push(
      toolStep("Check that the dashboard is visible", "assert", {
        detail: "Signed-in landing page renders with the account identity.",
        target: "main (Dashboard heading)",
      }),
    );
  }

  if (hasCheckout) {
    if (!compact && /explore|investigat/.test(p) && !/voucher|promo|discount|coupon/.test(p)) {
      steps.push({
        ...step(
          "Investigator agent Exploring cart and checkout",
          "Subagent pass over cart totals, discount stacking, and receipt math.",
        ),
        target: "cart and checkout",
      });
    }
    steps.push(
      toolStep("Click Add to Cart", "click", {
        detail: "Add the first item to the cart.",
        target: "button (Add to Cart, first product)",
      }),
    );
    if (!compact) {
      steps.push(
        toolStep("Click View Cart", "click", {
          detail: "Open the cart and review the items and total.",
          target: "a (View Cart link)",
        }),
      );
    }
    if (/voucher|promo|discount|coupon/.test(p)) {
      const promo = /promo/.test(p) && !/voucher/.test(p);
      steps.push(
        toolStep(promo ? "Type into Promo Code" : "Type into Voucher Code", "type", {
          detail: "Enter a discount code.",
          target: promo
            ? "input[name=promo] (Promo Code field)"
            : "input[name=voucher] (Voucher Code field)",
          value: "QA10",
        }),
        toolStep(promo ? "Click Apply Promo" : "Click Apply Voucher", "click", {
          detail: "Apply the code and watch the total.",
          target: promo ? "button (Apply Promo)" : "button (Apply Voucher)",
        }),
      );
      if (!compact) {
        steps.push(
          toolStep("Check that the discount is applied", "assert", {
            detail: "The total drops by the code amount exactly once.",
            target: "cart summary (Discount row)",
          }),
        );
      }
    }
    steps.push(
      toolStep("Click Checkout", "click", {
        detail: "Move from cart to payment.",
        target: "button (Checkout)",
      }),
      toolStep(/pay|payment/.test(p) ? "Click Pay Now" : "Click Place Order", "click", {
        detail: "Complete the order with a test payment method.",
        target: /pay|payment/.test(p) ? "button (Pay Now)" : "button (Place Order)",
      }),
      toolStep("Check that the order confirmation is shown", "assert", {
        detail: "Confirmation shows the order number and final total.",
        target: "main (Order confirmation)",
      }),
    );
  }

  if (hasSearch) {
    const quoted = prompt
      .match(/"([^"]{1,60})"|'([^']{1,60})'/)
      ?.slice(1)
      .find(Boolean);
    const filtering = /filter/.test(p) && !/search/.test(p);
    steps.push(
      toolStep(filtering ? "Type into Filter" : "Type into Search", "type", {
        detail: filtering ? "Narrow the list with a filter term." : "Search for a known term.",
        target: filtering
          ? "input[name=filter] (Filter field)"
          : "input[type=search] (Search field)",
        value: quoted ?? "test",
      }),
    );
    if (!filtering && !compact) {
      steps.push(
        toolStep("Click Search", "click", {
          detail: "Submit the search.",
          target: "button[type=submit] (Search button)",
        }),
      );
    }
    steps.push(
      toolStep("Click the First Result", "click", {
        detail: "Open the first matching result.",
        target: "a (First result)",
      }),
      toolStep("Check that the result detail is visible", "assert", {
        detail: "The detail view matches the selected result.",
        target: "main (Result detail)",
      }),
    );
  } else if (hasForm && !hasAuth) {
    steps.push(
      toolStep("Type into Name", "type", {
        detail: "Fill the first form field with a valid value.",
        target: "input[name=name] (Name field)",
        value: "QA Tester",
      }),
      toolStep("Type into Email", "type", {
        detail: "Fill the email field with a valid address.",
        target: "input[type=email] (Email field)",
        value: "qa@example.com",
      }),
      toolStep("Click Submit", "click", {
        detail: "Submit the form.",
        target: "button[type=submit] (Submit button)",
      }),
      toolStep("Check that a success message is shown", "assert", {
        detail: "Valid input is accepted and confirmed.",
        target: "main (Success message)",
      }),
    );
  }

  if (!hasAuth && !hasCheckout && !hasSearch && !hasForm) {
    steps.push(
      toolStep("Wait for the page to load", "wait", {
        detail: "Wait for the first render and data load to settle.",
        target: "main",
      }),
      toolStep("Click the Primary Action", "click", {
        detail: "Use the main call to action on the page.",
        target: "main button (Primary action)",
      }),
      scrollStep("the page"),
      toolStep("Check that the main content is visible", "assert", {
        detail: "Primary content renders without errors.",
        target: "main (Main content)",
      }),
      toolStep("Check that there are no error messages", "assert", {
        detail: "No error banners, broken images, or empty states.",
        target: "body (Error messages)",
      }),
    );
  } else if (!compact && steps.length < 7) {
    steps.push(scrollStep(hasAuth ? "the dashboard" : "the page"));
  }
  steps.push(screenshotStep());

  // Cap at 10, dropping the most expendable steps first; the Open, the
  // typed/clicked core actions, and the final screenshot always stay.
  const expendable = [
    /^Wait for/,
    /^Scroll through/,
    /^Click View Cart$/,
    /^Click Search$/,
    /^Check that the discount/,
    /^Check that the dashboard/,
    /^Investigator agent/,
  ];
  for (const pattern of expendable) {
    while (steps.length > 10) {
      const index = steps.findIndex((s) => pattern.test(s.action ?? s.label));
      if (index === -1) break;
      steps.splice(index, 1);
    }
  }
  while (steps.length > 10) {
    const asserts = steps.filter((s) => s.tool === "assert");
    const index =
      asserts.length > 1
        ? steps.findIndex(
            (s) => s.tool === "assert" && !/order confirmation/.test(s.action ?? s.label),
          )
        : -1;
    steps.splice(index === -1 ? steps.length - 2 : index, 1);
  }
  return steps;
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
