import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import type { Finding, YamlStepResult, YamlTestResult } from "@fharentic/shared/types";
import {
  type Browser,
  type BrowserContext,
  chromium,
  type Locator,
  type Page,
} from "playwright-core";
import { auditPage } from "./accessibility.js";
import { evidenceFinding, MASKED_VALUE } from "./domain.js";
import { findChromiumExecutable, isDestructiveLabel, validateTargetUrl } from "./real-run.js";
import {
  type LocatorSpec,
  renderArgs,
  resolveInside,
  type YamlStep,
  YamlTestError,
  type YamlTestFile,
} from "./yaml-test.js";

/**
 * YAML step runner over Playwright Chromium.
 *
 * Locators are label/role/text/placeholder/testId based (XPath is rejected);
 * a CSS escape hatch exists. Every resolved locator is cached in the data
 * dir and re-verified first on the next run; when the cached strategy stops
 * matching, resolution falls through the other strategies and the cache is
 * healed (recorded in the run activity).
 *
 * Honesty notes: `assertVisually` without an AI vision provider is a
 * screenshot + DOM/text check and says so. `act` is programmed exploration
 * (keyword-matched safe actions) unless a planner callback is supplied.
 * Node `javascript` runs in a vm sandbox without require/process.
 */

export interface YamlRunOptions {
  projectDir: string;
  dataDir: string;
  modules: YamlTestFile[];
  env: Record<string, string>;
  baseUrl?: string | null;
  params?: Record<string, string>;
  viewport?: { width: number; height: number };
  userAgent?: string;
  locale?: string;
  headless?: boolean;
  recordVideo?: boolean;
  stepTimeoutMs?: number;
  totalTimeoutMs?: number;
}

interface RecordedRequest {
  method: string;
  url: string;
  status: number | null;
}

const asRecord = (args: unknown): Record<string, unknown> =>
  args !== null && typeof args === "object" && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {};
const asString = (args: unknown, key?: string): string => {
  if (typeof args === "string") return args;
  const v = key ? asRecord(args)[key] : undefined;
  return v === undefined || v === null ? "" : String(v);
};
const locatorOf = (args: unknown): LocatorSpec => {
  if (typeof args === "string") return args;
  const rec = asRecord(args);
  const spec = rec.locator ?? rec.element ?? rec.label ?? rec.text ?? rec.name;
  if (typeof spec === "string") return spec;
  if (spec !== null && typeof spec === "object") return spec as LocatorSpec;
  // The args object itself may be a locator spec ({role, name}, {css}, …).
  if (rec.role || rec.css || rec.testId || rec.placeholder) return rec as LocatorSpec;
  throw new YamlTestError(
    "step needs a locator: a label string or {role, name} / {label} / {text} / {placeholder} / {testId} / {css}",
  );
};

const truncate = (s: string, max = 300): string => (s.length > max ? `${s.slice(0, max)}…` : s);

// --- Locator cache -------------------------------------------------------------

interface CacheEntry {
  strategy: string;
  url: string;
  resolvedAt: string;
}
type LocatorCache = Record<string, CacheEntry>;

const cacheFile = (dataDir: string) => join(dataDir, "locator-cache.json");
const loadCache = (dataDir: string): LocatorCache => {
  try {
    return JSON.parse(readFileSync(cacheFile(dataDir), "utf8")) as LocatorCache;
  } catch {
    return {};
  }
};
const saveCache = (dataDir: string, cache: LocatorCache) => {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(cacheFile(dataDir), JSON.stringify(cache, null, 2));
};

// --- PNG pixel diff (8-bit, non-interlaced; what Chromium screenshots are) ----

interface PngImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}
function decodePng(buffer: Buffer): PngImage {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  const idat: Buffer[] = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8] as number;
      colorType = data[9] as number;
      if (data[12] !== 0) throw new Error("interlaced PNG not supported for visualDiff");
    } else if (type === "IDAT") idat.push(Buffer.from(data));
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  if (bitDepth !== 8) throw new Error(`visualDiff supports 8-bit PNGs, got ${bitDepth}-bit`);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!channels) throw new Error(`visualDiff does not support PNG color type ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rgba = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)] as number;
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? (out[i - channels] as number) : 0;
      const up = prev[i] as number;
      const upLeft = i >= channels ? (prev[i - channels] as number) : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[i] = ((row[i] as number) + predictor) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const src = x * channels;
      const dst = (y * width + x) * 4;
      rgba[dst] = out[src] as number;
      rgba[dst + 1] = channels > 1 ? (out[src + 1] as number) : (out[src] as number);
      rgba[dst + 2] = channels > 2 ? (out[src + 2] as number) : (out[src] as number);
      rgba[dst + 3] = channels > 3 ? (out[src + 3] as number) : 255;
    }
    prev = out;
  }
  return { width, height, rgba };
}

/** Fraction of pixels differing beyond a small per-channel tolerance. */
export function pngDiffRatio(a: Buffer, b: Buffer): number {
  const imgA = decodePng(a);
  const imgB = decodePng(b);
  if (imgA.width !== imgB.width || imgA.height !== imgB.height) return 1;
  let diff = 0;
  const pixels = imgA.width * imgA.height;
  for (let i = 0; i < pixels * 4; i += 4) {
    if (
      Math.abs((imgA.rgba[i] as number) - (imgB.rgba[i] as number)) > 8 ||
      Math.abs((imgA.rgba[i + 1] as number) - (imgB.rgba[i + 1] as number)) > 8 ||
      Math.abs((imgA.rgba[i + 2] as number) - (imgB.rgba[i + 2] as number)) > 8
    ) {
      diff += 1;
    }
  }
  return pixels ? diff / pixels : 0;
}

// --- Runner ----------------------------------------------------------------------

export async function runYamlTest(
  test: YamlTestFile,
  options: YamlRunOptions,
): Promise<YamlTestResult> {
  const startedAt = Date.now();
  const activity: string[] = [];
  const stepResults: YamlStepResult[] = [];
  const findings: Finding[] = [];
  const consoleErrors: string[] = [];
  const networkErrors: string[] = [];
  const recorded: RecordedRequest[] = [];
  let recording = false;
  const vars: Record<string, string> = {};
  const params: Record<string, string> = {};
  for (const p of test.parameters) if (p.default !== undefined) params[p.name] = p.default;
  Object.assign(params, options.params ?? {});
  const ctx = { env: options.env, params, vars };
  const cache = loadCache(options.dataDir);
  let cacheDirty = false;
  const stepTimeout = options.stepTimeoutMs ?? 5_000;
  const deadline = startedAt + (options.totalTimeoutMs ?? 120_000);
  let softFailures = 0;
  let hardFailure: string | null = null;
  let blocked: string | null = null;
  let video: string | null = null;

  const baseUrl = options.baseUrl ?? null;
  const startUrlRaw = test.url ? renderArgs(test.url, ctx) : baseUrl;
  const startUrl = typeof startUrlRaw === "string" ? startUrlRaw : null;

  const finish = (status: YamlTestResult["status"], error?: string): YamlTestResult => {
    if (cacheDirty) {
      try {
        saveCache(options.dataDir, cache);
      } catch {
        activity.push("locator cache could not be written");
      }
    }
    return {
      testId: test.id,
      path: test.path,
      status,
      durationMs: Date.now() - startedAt,
      steps: stepResults,
      activity,
      consoleErrors,
      networkErrors,
      findings,
      video,
      ...(error ? { error } : {}),
    };
  };

  if (!startUrl) {
    return finish(
      "blocked",
      "no url in the test file and no environment baseUrl in fharentic.config.yaml",
    );
  }
  const absoluteStart = /^https?:\/\//i.test(startUrl)
    ? startUrl
    : baseUrl
      ? new URL(startUrl, baseUrl).toString()
      : startUrl;
  const verdict = validateTargetUrl(absoluteStart);
  if (!verdict.ok) return finish("blocked", verdict.reason);

  // authLoad before navigation: create the context from saved storage state.
  const authDir = join(options.dataDir, "auth");
  const authFile = (name: string) => join(authDir, `${name.replace(/[^A-Za-z0-9._-]/g, "-")}.json`);
  let storageState: string | undefined;
  for (const s of [...test.before, ...test.steps]) {
    if (s.action === "authLoad") {
      const name = asString(renderArgs(s.args, ctx), "name") || "default";
      if (existsSync(authFile(name))) storageState = authFile(name);
      else blocked = `authLoad "${name}": no saved auth state (run authSave first)`;
      break;
    }
  }
  if (blocked) return finish("blocked", blocked);

  let browser: Browser;
  try {
    const executablePath = findChromiumExecutable();
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : { channel: "chrome" }),
      headless: options.headless ?? true,
      args: ["--no-sandbox"],
    });
  } catch (e) {
    return finish(
      "blocked",
      `Chromium launch failed: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`,
    );
  }

  const videoDir = join(
    options.dataDir,
    "videos",
    `yaml-${test.id.replace(/[^A-Za-z0-9-]/g, "-")}`,
  );
  let context: BrowserContext;
  const pages: Page[] = [];
  let page: Page;
  const extraHeaders: Record<string, string> = {};
  let dialogPolicy: { action: "accept" | "dismiss"; promptText?: string } | null = null;
  const mocks = new Map<string, (route: never) => Promise<void>>();

  const wirePage = (p: Page) => {
    p.setDefaultTimeout(stepTimeout);
    p.on("console", (msg) => {
      if (msg.type() === "error" && consoleErrors.length < 50)
        consoleErrors.push(truncate(msg.text(), 500));
    });
    p.on("pageerror", (err) => {
      if (consoleErrors.length < 50)
        consoleErrors.push(truncate(`Page error: ${err.message}`, 500));
    });
    p.on("dialog", (dialog) => {
      const policy = dialogPolicy;
      dialogPolicy = null;
      activity.push(`dialog "${truncate(dialog.message(), 80)}" -> ${policy?.action ?? "dismiss"}`);
      if (policy?.action === "accept") void dialog.accept(policy.promptText).catch(() => undefined);
      else void dialog.dismiss().catch(() => undefined);
    });
    p.on("response", (res) => {
      const req = res.request();
      if (recording) recorded.push({ method: req.method(), url: res.url(), status: res.status() });
      if (res.status() >= 400 && networkErrors.length < 50)
        networkErrors.push(`${req.method()} ${truncate(res.url(), 200)} -> ${res.status()}`);
    });
    p.on("requestfailed", (req) => {
      if (recording) recorded.push({ method: req.method(), url: req.url(), status: null });
    });
  };

  try {
    context = await browser.newContext({
      viewport: options.viewport ?? { width: 1280, height: 720 },
      ...(options.userAgent ? { userAgent: options.userAgent } : {}),
      ...(options.locale ? { locale: options.locale } : {}),
      ...(storageState ? { storageState } : {}),
      ...(options.recordVideo
        ? { recordVideo: { dir: videoDir, size: options.viewport ?? { width: 1280, height: 720 } } }
        : {}),
    });
    page = await context.newPage();
    pages.push(page);
    wirePage(page);
    context.on("page", (popup) => {
      if (!pages.includes(popup)) {
        pages.push(popup);
        wirePage(popup);
      }
    });
  } catch (e) {
    await browser.close().catch(() => undefined);
    return finish(
      "blocked",
      `browser context failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }

  const resolveUrl = (raw: string): string => {
    const abs = /^https?:\/\//i.test(raw)
      ? raw
      : new URL(raw, page.url() === "about:blank" ? verdict.url : page.url()).toString();
    const v = validateTargetUrl(abs);
    if (!v.ok) throw new YamlTestError(v.reason);
    return v.url;
  };

  // Locator resolution with cache verify + heal.
  const strategiesFor = (
    spec: LocatorSpec,
  ): { name: string; make: (root: Page | Locator) => Locator }[] => {
    const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (typeof spec === "string") {
      const re = new RegExp(`^${escapeRe(spec)}$`, "i");
      const loose = new RegExp(escapeRe(spec), "i");
      return [
        { name: "role-button", make: (r) => r.getByRole("button", { name: re }) },
        { name: "role-link", make: (r) => r.getByRole("link", { name: re }) },
        { name: "label", make: (r) => r.getByLabel(loose) },
        { name: "placeholder", make: (r) => r.getByPlaceholder(loose) },
        { name: "text", make: (r) => r.getByText(re) },
        { name: "text-loose", make: (r) => r.getByText(loose) },
      ];
    }
    if (spec.css) {
      if (/^\s*(\/\/|xpath=)/i.test(spec.css))
        throw new YamlTestError("XPath locators are not supported; use role/label/text/testId");
      return [{ name: "css", make: (r) => r.locator(spec.css as string) }];
    }
    const out: { name: string; make: (root: Page | Locator) => Locator }[] = [];
    if (spec.role) {
      const role = spec.role as Parameters<Page["getByRole"]>[0];
      out.push({
        name: `role-${spec.role}`,
        make: (r) =>
          r.getByRole(role, {
            ...(spec.name
              ? { name: spec.exact ? spec.name : new RegExp(escapeRe(spec.name), "i") }
              : {}),
            ...(spec.exact ? { exact: true } : {}),
          }),
      });
    }
    if (spec.label)
      out.push({
        name: "label",
        make: (r) => r.getByLabel(spec.label as string, { exact: spec.exact }),
      });
    if (spec.placeholder)
      out.push({
        name: "placeholder",
        make: (r) => r.getByPlaceholder(spec.placeholder as string),
      });
    if (spec.testId)
      out.push({ name: "testId", make: (r) => r.getByTestId(spec.testId as string) });
    if (spec.text)
      out.push({
        name: "text",
        make: (r) => r.getByText(spec.text as string, { exact: spec.exact }),
      });
    if (spec.name && !spec.role) {
      out.push({
        name: "role-button",
        make: (r) =>
          r.getByRole("button", { name: new RegExp(escapeRe(spec.name as string), "i") }),
      });
      out.push({
        name: "label",
        make: (r) => r.getByLabel(new RegExp(escapeRe(spec.name as string), "i")),
      });
      out.push({
        name: "text",
        make: (r) => r.getByText(new RegExp(escapeRe(spec.name as string), "i")),
      });
    }
    if (!out.length) throw new YamlTestError(`empty locator spec: ${JSON.stringify(spec)}`);
    return out;
  };

  let stepPath = "";
  const resolveLocator = async (spec: LocatorSpec): Promise<Locator> => {
    let root: Page | Locator = page;
    let effective = spec;
    if (typeof spec === "object" && spec.context) {
      root = await resolveLocator(spec.context);
      const { context: _c, ...rest } = spec;
      effective = rest;
    }
    const strategies = strategiesFor(effective);
    const key = `${test.id}:${stepPath}:${JSON.stringify(spec)}`;
    const cached = cache[key];
    const ordered = cached
      ? [
          ...strategies.filter((s) => s.name === cached.strategy),
          ...strategies.filter((s) => s.name !== cached.strategy),
        ]
      : strategies;
    const nth = typeof effective === "object" ? effective.nth : undefined;
    for (const strategy of ordered) {
      const locator = strategy.make(root);
      const count = await locator.count().catch(() => 0);
      if (count > 0) {
        const picked = nth !== undefined ? locator.nth(nth) : locator.first();
        if (cached && cached.strategy !== strategy.name) {
          activity.push(
            `locator healed at ${stepPath}: cached "${cached.strategy}" no longer matches, "${strategy.name}" does; cache updated`,
          );
        } else if (cached) {
          activity.push(`locator cache verified at ${stepPath} (${strategy.name})`);
        }
        if (!cached || cached.strategy !== strategy.name) {
          cache[key] = {
            strategy: strategy.name,
            url: page.url(),
            resolvedAt: new Date().toISOString(),
          };
          cacheDirty = true;
        }
        return picked;
      }
    }
    throw new YamlTestError(
      `locator not found: ${typeof spec === "string" ? JSON.stringify(spec) : JSON.stringify(spec)} on ${page.url()}`,
    );
  };

  const screenshotTo = async (name: string): Promise<string> => {
    const dir = join(options.dataDir, "screenshots");
    mkdirSync(dir, { recursive: true });
    const file = join(
      dir,
      `${test.id.replace(/[^A-Za-z0-9-]/g, "-")}-${name.replace(/[^A-Za-z0-9-]/g, "-")}.png`,
    );
    await page.screenshot({ path: file, timeout: stepTimeout });
    return file;
  };

  const pageText = async (): Promise<string> =>
    // biome-ignore lint/performance/useDomNodeTextContent: rendered text is the point (hidden text must not match)
    page.evaluate(() => document.body?.innerText ?? "").catch(() => "");

  const assertText = async (text: string, shouldContain = true) => {
    const body = await pageText();
    const found = body.toLowerCase().includes(text.toLowerCase());
    if (found !== shouldContain) {
      throw new YamlTestError(
        shouldContain
          ? `page does not contain ${JSON.stringify(truncate(text, 120))} (at ${page.url()})`
          : `page unexpectedly contains ${JSON.stringify(truncate(text, 120))}`,
      );
    }
    return `page ${shouldContain ? "contains" : "does not contain"} ${JSON.stringify(truncate(text, 80))}`;
  };

  // --- Step execution -----------------------------------------------------------
  const execStep = async (step: YamlStep, path: string): Promise<string> => {
    stepPath = path;
    const args = renderArgs(step.args, ctx);
    const rec = asRecord(args);
    const timeout = step.timeout ?? stepTimeout;
    switch (step.action) {
      case "navigate": {
        const url = resolveUrl(asString(args, "url") || verdict.url);
        const res = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15_000 });
        if (res && res.status() >= 400)
          throw new YamlTestError(`navigation to ${url} returned ${res.status()}`);
        return `opened ${page.url()}`;
      }
      case "click":
      case "doubleClick":
      case "rightClick":
      case "hover":
      case "focus":
      case "blur": {
        const locator = await resolveLocator(locatorOf(args));
        if (step.action === "click") await locator.click({ timeout });
        else if (step.action === "doubleClick") await locator.dblclick({ timeout });
        else if (step.action === "rightClick") await locator.click({ button: "right", timeout });
        else if (step.action === "hover") await locator.hover({ timeout });
        else if (step.action === "focus") await locator.focus({ timeout });
        else await locator.blur({ timeout });
        return `${step.action} done at ${page.url()}`;
      }
      case "dragAndDrop": {
        const from = await resolveLocator((rec.from ?? rec.source) as LocatorSpec);
        const to = await resolveLocator((rec.to ?? rec.target) as LocatorSpec);
        await from.dragTo(to, { timeout });
        return "dragged element onto target";
      }
      case "type": {
        const locator = await resolveLocator(locatorOf(args));
        const value = asString(args, "value") || asString(args, "text");
        if (rec.clear === false) await locator.pressSequentially(value, { timeout });
        else await locator.fill(value, { timeout });
        const sensitive = /password|secret|token|otp|pin/i.test(JSON.stringify(locatorOf(args)));
        return `typed ${sensitive ? MASKED_VALUE : JSON.stringify(truncate(value, 60))}`;
      }
      case "select": {
        const locator = await resolveLocator(locatorOf(args));
        const value = asString(args, "value");
        const label = asString(args, "option") || asString(args, "label");
        await locator.selectOption(value ? { value } : { label }, { timeout });
        return `selected ${JSON.stringify(value || label)}`;
      }
      case "press": {
        const key = asString(args, "key") || asString(args);
        if (rec.locator || rec.label || rec.element) {
          const locator = await resolveLocator(locatorOf(args));
          await locator.press(key, { timeout });
        } else await page.keyboard.press(key);
        return `pressed ${key}`;
      }
      case "keyDown":
        await page.keyboard.down(asString(args, "key") || asString(args));
        return "key down";
      case "keyUp":
        await page.keyboard.up(asString(args, "key") || asString(args));
        return "key up";
      case "copy":
        await page.keyboard.press("ControlOrMeta+c");
        return "copied selection";
      case "paste":
        await page.keyboard.press("ControlOrMeta+v");
        return "pasted";
      case "scroll": {
        const direction = (asString(args, "direction") || asString(args) || "down").toLowerCase();
        const amount = typeof rec.amount === "number" ? rec.amount : 600;
        if (rec.locator || rec.label || rec.element) {
          const locator = await resolveLocator(locatorOf(args));
          await locator.scrollIntoViewIfNeeded({ timeout });
          return "scrolled element into view";
        }
        const [x, y] =
          direction === "up"
            ? [0, -amount]
            : direction === "left"
              ? [-amount, 0]
              : direction === "right"
                ? [amount, 0]
                : [0, amount];
        await page.mouse.wheel(x, y);
        await page.waitForTimeout(200);
        return `scrolled ${direction} ${amount}px`;
      }
      case "newTab": {
        const popup = await context.newPage();
        pages.push(popup);
        wirePage(popup);
        page = popup;
        const url = asString(args, "url") || asString(args);
        if (url)
          await page.goto(resolveUrl(url), { waitUntil: "domcontentloaded", timeout: 15_000 });
        return `new tab (${pages.length} open) at ${page.url()}`;
      }
      case "switchTab": {
        const index = typeof rec.index === "number" ? rec.index : Number(asString(args)) || 0;
        const contains = asString(args, "urlContains");
        const target = contains ? pages.find((p) => p.url().includes(contains)) : pages[index];
        if (!target)
          throw new YamlTestError(
            `switchTab: no tab ${contains ? `matching ${contains}` : `at index ${index}`} (${pages.length} open)`,
          );
        page = target;
        await page.bringToFront();
        return `switched to tab at ${page.url()}`;
      }
      case "closeTab": {
        const closing = page;
        await closing.close().catch(() => undefined);
        const idx = pages.indexOf(closing);
        if (idx >= 0) pages.splice(idx, 1);
        if (!pages.length) throw new YamlTestError("closeTab closed the last tab");
        page = pages[pages.length - 1] as Page;
        return `closed tab; ${pages.length} remain`;
      }
      case "goBack":
        await page.goBack({ timeout: 15_000 });
        return `back to ${page.url()}`;
      case "goForward":
        await page.goForward({ timeout: 15_000 });
        return `forward to ${page.url()}`;
      case "refresh":
        await page.reload({ waitUntil: "domcontentloaded", timeout: 15_000 });
        return `refreshed ${page.url()}`;
      case "dialog": {
        const action = (asString(args, "action") || asString(args) || "dismiss").toLowerCase();
        if (action !== "accept" && action !== "dismiss")
          throw new YamlTestError(`dialog action must be accept or dismiss, got "${action}"`);
        dialogPolicy = {
          action,
          ...(rec.promptText ? { promptText: String(rec.promptText) } : {}),
        };
        return `next dialog will be ${action}ed`;
      }
      case "wait": {
        const ms =
          typeof args === "number"
            ? args
            : typeof rec.ms === "number"
              ? rec.ms
              : Number(asString(args)) || 0;
        if (ms > 30_000)
          throw new YamlTestError("wait is capped at 30000ms; prefer waitForUrl/checkElement");
        await page.waitForTimeout(ms);
        return `waited ${ms}ms`;
      }
      case "waitForUrl": {
        const pattern = new RegExp(
          asString(args, "url") || asString(args, "pattern") || asString(args),
        );
        const limit = Date.now() + Math.max(timeout, 10_000);
        while (!pattern.test(page.url())) {
          if (Date.now() > limit)
            throw new YamlTestError(`URL ${page.url()} never matched ${pattern}`);
          await page.waitForTimeout(200);
        }
        return `URL is ${page.url()}`;
      }
      case "waitForUrlNotToMatch": {
        const pattern = new RegExp(
          asString(args, "url") || asString(args, "pattern") || asString(args),
        );
        const limit = Date.now() + Math.max(timeout, 10_000);
        while (pattern.test(page.url())) {
          if (Date.now() > limit)
            throw new YamlTestError(`URL still matches ${pattern} (${page.url()})`);
          await page.waitForTimeout(200);
        }
        return `URL no longer matches (${page.url()})`;
      }
      case "checkPageContains":
        return assertText(asString(args, "text") || asString(args));
      case "checkPageDoesNotContain":
        return assertText(asString(args, "text") || asString(args), false);
      case "checkElement": {
        const locator = await resolveLocator(locatorOf(args));
        const visible = await locator.isVisible().catch(() => false);
        const wantVisible = rec.visible !== false;
        if (visible !== wantVisible)
          throw new YamlTestError(
            `element is ${visible ? "visible" : "not visible"}, expected ${wantVisible ? "visible" : "hidden"}`,
          );
        return `element ${visible ? "visible" : "hidden"} as expected`;
      }
      case "checkElementAttribute": {
        const locator = await resolveLocator(locatorOf(args));
        const attribute = asString(args, "attribute");
        const actual = await locator.getAttribute(attribute, { timeout });
        const expected = asString(args, "value");
        const contains = asString(args, "contains");
        if (expected && actual !== expected)
          throw new YamlTestError(
            `attribute ${attribute} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
          );
        if (contains && !(actual ?? "").includes(contains))
          throw new YamlTestError(
            `attribute ${attribute} ${JSON.stringify(actual)} does not contain ${JSON.stringify(contains)}`,
          );
        return `attribute ${attribute}=${JSON.stringify(actual)}`;
      }
      case "checkElementContent": {
        const locator = await resolveLocator(locatorOf(args));
        const actual = ((await locator.textContent({ timeout })) ?? "").trim();
        const expected = asString(args, "text") || asString(args, "value");
        const contains = asString(args, "contains");
        if (expected && actual !== expected)
          throw new YamlTestError(
            `element content is ${JSON.stringify(truncate(actual, 120))}, expected ${JSON.stringify(expected)}`,
          );
        if (contains && !actual.toLowerCase().includes(contains.toLowerCase()))
          throw new YamlTestError(
            `element content ${JSON.stringify(truncate(actual, 120))} does not contain ${JSON.stringify(contains)}`,
          );
        return `element content ${JSON.stringify(truncate(actual, 80))}`;
      }
      case "checkElementName": {
        const locator = await resolveLocator(locatorOf(args));
        const name = await locator.evaluate((el) => {
          const input = el as HTMLInputElement;
          return (
            el.getAttribute("aria-label")?.trim() ||
            (input.id
              ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent?.trim()
              : "") ||
            el.closest("label")?.textContent?.trim() ||
            input.placeholder?.trim() ||
            (el.textContent ?? "").trim()
          );
        });
        const expected =
          asString(args, "name") || asString(args, "text") || asString(args, "contains");
        if (expected && !name.toLowerCase().includes(expected.toLowerCase()))
          throw new YamlTestError(
            `accessible name is ${JSON.stringify(name)}, expected to contain ${JSON.stringify(expected)}`,
          );
        if (!name) throw new YamlTestError("element has no accessible name");
        return `accessible name ${JSON.stringify(name)}`;
      }
      case "checkElementStyle": {
        const locator = await resolveLocator(locatorOf(args));
        const property = asString(args, "property");
        const actual = await locator.evaluate(
          (el, prop) => getComputedStyle(el).getPropertyValue(prop),
          property,
        );
        const expected = asString(args, "value");
        if (expected && actual.trim() !== expected)
          throw new YamlTestError(
            `style ${property} is ${JSON.stringify(actual.trim())}, expected ${JSON.stringify(expected)}`,
          );
        return `style ${property}: ${actual.trim()}`;
      }
      case "assert": {
        if (typeof args === "string") return assertText(args);
        if (rec.text) return assertText(String(rec.text));
        if (rec.url) {
          if (!new RegExp(String(rec.url)).test(page.url()))
            throw new YamlTestError(`URL ${page.url()} does not match ${String(rec.url)}`);
          return `URL matches ${String(rec.url)}`;
        }
        if (rec.element || rec.locator || rec.label) {
          const locator = await resolveLocator(locatorOf(args));
          if (!(await locator.isVisible().catch(() => false)))
            throw new YamlTestError("asserted element is not visible");
          return "asserted element is visible";
        }
        throw new YamlTestError("assert needs text, url, or element");
      }
      case "assertVisually": {
        const shot = await screenshotTo(`assert-${path}`);
        const text = asString(args, "text") || (typeof args === "string" ? args : "");
        let detail = `screenshot saved (${shot}); no AI vision provider configured, so this is a DOM/text check, not a visual judgement`;
        if (text) detail = `${await assertText(text)}; ${detail}`;
        if (rec.element || rec.locator || rec.label) {
          const locator = await resolveLocator(locatorOf(args));
          if (!(await locator.isVisible().catch(() => false)))
            throw new YamlTestError(`assertVisually element not visible (screenshot: ${shot})`);
          detail = `element visible; ${detail}`;
        }
        return detail;
      }
      case "screenshot": {
        const shot = await screenshotTo(asString(args, "name") || path);
        return `screenshot saved (${shot})`;
      }
      case "extract": {
        const locator = await resolveLocator(locatorOf(args));
        const as = asString(args, "as") || asString(args, "name");
        if (!as) throw new YamlTestError("extract needs `as: <variable name>`");
        const attribute = asString(args, "attribute");
        const value = attribute
          ? ((await locator.getAttribute(attribute, { timeout })) ?? "")
          : ((await locator.textContent({ timeout })) ?? "").trim();
        vars[as] = value;
        return `extracted {{ vars.${as} }} = ${JSON.stringify(truncate(value, 80))}`;
      }
      case "act": {
        const goal = asString(args, "goal") || asString(args);
        if (!goal) throw new YamlTestError("act needs a goal");
        const precondition = asString(args, "precondition");
        const postcondition = asString(args, "postcondition");
        if (precondition) await assertText(precondition);
        const detail = await programmedAct(goal);
        if (postcondition) await assertText(postcondition);
        return detail;
      }
      case "request":
      case "graphqlRequest": {
        const url = resolveUrl(asString(args, "url"));
        const method = (
          asString(args, "method") || (step.action === "graphqlRequest" ? "POST" : "GET")
        ).toUpperCase();
        const headers = (rec.headers ?? {}) as Record<string, string>;
        const body =
          step.action === "graphqlRequest"
            ? JSON.stringify({ query: asString(args, "query"), variables: rec.variables ?? {} })
            : rec.body !== undefined
              ? typeof rec.body === "string"
                ? rec.body
                : JSON.stringify(rec.body)
              : undefined;
        const allHeaders =
          step.action === "graphqlRequest"
            ? { "content-type": "application/json", ...headers }
            : headers;
        // Same-origin requests go through the page fetch so route mocks,
        // cookies and extra headers apply exactly as the app sees them.
        let status: number;
        let text: string;
        const sameOrigin =
          page.url() !== "about:blank" && new URL(url).origin === new URL(page.url()).origin;
        if (sameOrigin) {
          const viaPage = await page.evaluate(
            async ({ u, m, h, b }) => {
              const res = await fetch(u, {
                method: m,
                headers: h,
                ...(b !== undefined ? { body: b } : {}),
                credentials: "include",
              });
              return { status: res.status, text: await res.text() };
            },
            { u: url, m: method, h: allHeaders, b: body },
          );
          status = viaPage.status;
          text = viaPage.text;
        } else {
          const res = await page.request.fetch(url, {
            method,
            headers: allHeaders,
            ...(body !== undefined ? { data: body } : {}),
            timeout: 15_000,
          });
          status = res.status();
          text = await res.text().catch(() => "");
        }
        const expectStatus = typeof rec.expectStatus === "number" ? rec.expectStatus : undefined;
        if (expectStatus !== undefined && status !== expectStatus)
          throw new YamlTestError(
            `${method} ${url} returned ${status}, expected ${expectStatus}: ${truncate(text, 200)}`,
          );
        const saveAs = asString(args, "saveAs");
        if (saveAs) vars[saveAs] = truncate(text, 5_000);
        const contains = asString(args, "contains");
        if (contains && !text.includes(contains))
          throw new YamlTestError(
            `response does not contain ${JSON.stringify(contains)}: ${truncate(text, 200)}`,
          );
        return `${method} ${url} -> ${status} (${text.length} bytes)`;
      }
      case "mock": {
        const pattern = asString(args, "url") || asString(args, "pattern");
        if (!pattern) throw new YamlTestError("mock needs a url pattern");
        const status = typeof rec.status === "number" ? rec.status : 200;
        const body =
          rec.body !== undefined
            ? typeof rec.body === "string"
              ? rec.body
              : JSON.stringify(rec.body)
            : "";
        const handler = async (route: { fulfill: (o: object) => Promise<void> }) => {
          await route.fulfill({
            status,
            contentType: asString(args, "contentType") || "application/json",
            body,
          });
        };
        mocks.set(pattern, handler as never);
        await page.route(pattern, handler as never);
        return `mocking ${pattern} -> ${status}`;
      }
      case "removeRouteMock": {
        const pattern = asString(args, "url") || asString(args, "pattern") || asString(args);
        if (pattern) {
          const handler = mocks.get(pattern);
          await page.unroute(pattern, handler as never).catch(() => undefined);
          mocks.delete(pattern);
          return `removed mock ${pattern}`;
        }
        for (const [p, handler] of mocks)
          await page.unroute(p, handler as never).catch(() => undefined);
        mocks.clear();
        return "removed all route mocks";
      }
      case "recordRequests":
        recorded.length = 0;
        recording = true;
        return "recording requests from now on";
      case "getRecordedRequests": {
        const contains = asString(args, "contains") || asString(args, "urlContains");
        const minCount = typeof rec.minCount === "number" ? rec.minCount : contains ? 1 : 0;
        // Condition wait: give in-flight requests a chance to land.
        const waitLimit = Date.now() + Math.max(timeout, 3_000);
        let matching = contains ? recorded.filter((r) => r.url.includes(contains)) : recorded;
        while (matching.length < minCount && Date.now() < waitLimit) {
          await page.waitForTimeout(150);
          matching = contains ? recorded.filter((r) => r.url.includes(contains)) : recorded;
        }
        const saveAs = asString(args, "saveAs");
        if (saveAs) vars[saveAs] = JSON.stringify(matching);
        if (matching.length < minCount)
          throw new YamlTestError(
            `expected at least ${minCount} recorded request(s)${contains ? ` containing ${JSON.stringify(contains)}` : ""}, got ${matching.length}`,
          );
        return `${matching.length} recorded request(s)${contains ? ` matching ${JSON.stringify(contains)}` : ""}`;
      }
      case "header": {
        const name = asString(args, "name");
        const value = asString(args, "value");
        if (!name) throw new YamlTestError("header needs name and value");
        extraHeaders[name] = value;
        await context.setExtraHTTPHeaders(extraHeaders);
        return `header ${name} set for subsequent requests`;
      }
      case "cookie": {
        const name = asString(args, "name");
        const value = asString(args, "value");
        if (!name) throw new YamlTestError("cookie needs name and value");
        await context.addCookies([{ name, value, url: asString(args, "url") || page.url() }]);
        return `cookie ${name} set`;
      }
      case "localStorage": {
        if (rec.clear === true) {
          await page.evaluate(() => localStorage.clear());
          return "localStorage cleared";
        }
        const key = asString(args, "key");
        if (!key) throw new YamlTestError("localStorage needs key and value (or clear: true)");
        await page.evaluate(
          ([k, v]) => localStorage.setItem(k as string, v as string),
          [key, asString(args, "value")],
        );
        return `localStorage ${key} set`;
      }
      case "authSave": {
        const name = asString(args, "name") || asString(args) || "default";
        mkdirSync(authDir, { recursive: true });
        await context.storageState({ path: authFile(name) });
        return `auth state saved as "${name}" (local data dir, gitignored)`;
      }
      case "authLoad": {
        const name = asString(args, "name") || asString(args) || "default";
        if (storageState === authFile(name)) return `auth state "${name}" loaded at context start`;
        if (!existsSync(authFile(name)))
          throw new YamlTestError(`authLoad "${name}": no saved auth state (run authSave first)`);
        const state = JSON.parse(readFileSync(authFile(name), "utf8")) as {
          cookies?: Parameters<BrowserContext["addCookies"]>[0];
        };
        if (state.cookies?.length) await context.addCookies(state.cookies);
        return `auth cookies for "${name}" loaded (localStorage origins apply on next navigation from a fresh context)`;
      }
      case "visualDiff": {
        const name = (asString(args, "name") || asString(args) || "baseline").replace(
          /[^A-Za-z0-9-]/g,
          "-",
        );
        const threshold = typeof rec.threshold === "number" ? rec.threshold : 0.01;
        const dir = join(options.dataDir, "baselines", test.id.replace(/[^A-Za-z0-9-]/g, "-"));
        mkdirSync(dir, { recursive: true });
        const baselineFile = join(dir, `${name}.png`);
        const shot = await page.screenshot({ timeout });
        if (!existsSync(baselineFile) || rec.update === true) {
          writeFileSync(baselineFile, shot);
          return `visual baseline "${name}" ${rec.update === true ? "updated" : "created"} (${baselineFile}); re-run to compare`;
        }
        const ratio = pngDiffRatio(readFileSync(baselineFile), shot);
        const actualFile = join(dir, `${name}.actual.png`);
        writeFileSync(actualFile, shot);
        if (ratio > threshold)
          throw new YamlTestError(
            `visual diff "${name}": ${(ratio * 100).toFixed(2)}% of pixels differ (threshold ${(threshold * 100).toFixed(2)}%); actual saved to ${actualFile}`,
          );
        return `visual diff "${name}" within threshold (${(ratio * 100).toFixed(3)}% pixels differ)`;
      }
      case "offline":
        await context.setOffline(true);
        return "browser is offline";
      case "online":
        await context.setOffline(false);
        return "browser is online";
      case "javascript": {
        const code = asString(args, "code") || asString(args);
        if (!code) throw new YamlTestError("javascript needs code");
        const saveAs = asString(args, "saveAs");
        if (asString(args, "runtime") === "node") {
          const { runInNewContext } = await import("node:vm");
          if (/\b(require|process|import|child_process|fs)\b/.test(code))
            throw new YamlTestError(
              "Node javascript is sandboxed: require/process/import/fs are not available",
            );
          const result = runInNewContext(code, Object.freeze({}), { timeout: 1_000 });
          if (saveAs) vars[saveAs] = String(result ?? "");
          return `node javascript (vm sandbox) -> ${truncate(String(result ?? ""), 120)}`;
        }
        const result = await Promise.race([
          page.evaluate((src) => {
            // biome-ignore lint/security/noGlobalEval: the javascript step is the feature; it runs in the page
            // biome-ignore lint/complexity/noCommaOperator: indirect eval keeps page scope
            return (0, eval)(src) as unknown;
          }, code),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new YamlTestError("javascript step timed out after 5000ms")),
              5_000,
            ),
          ),
        ]);
        if (saveAs)
          vars[saveAs] = typeof result === "string" ? result : JSON.stringify(result ?? "");
        return `page javascript -> ${truncate(JSON.stringify(result ?? null), 120)}`;
      }
      case "if": {
        const condition = (rec.condition ?? {}) as Record<string, unknown>;
        let holds = false;
        if (condition.checkPageContains)
          holds = (await pageText())
            .toLowerCase()
            .includes(String(condition.checkPageContains).toLowerCase());
        else if (condition.urlMatches)
          holds = new RegExp(String(condition.urlMatches)).test(page.url());
        else if (condition.elementVisible) {
          try {
            const locator = await resolveLocator(condition.elementVisible as LocatorSpec);
            holds = await locator.isVisible().catch(() => false);
          } catch {
            holds = false;
          }
        } else
          throw new YamlTestError(
            "if needs condition.checkPageContains, urlMatches, or elementVisible",
          );
        const branch = (holds ? rec.then : rec.else) as unknown[] | undefined;
        activity.push(`if condition ${holds ? "held" : "did not hold"} at ${path}`);
        if (branch?.length) {
          const { parseStep } = await import("./yaml-test.js");
          for (const [i, raw] of branch.entries()) {
            await runOne(
              parseStep(raw, `${path}.${holds ? "then" : "else"}[${i}]`),
              `${path}.${holds ? "then" : "else"}[${i}]`,
            );
          }
        }
        return `if branch ${holds ? "then" : "else"} executed`;
      }
      case "module": {
        const moduleId = asString(args, "module") || asString(args, "id") || asString(args);
        const mod = options.modules.find((m) => m.id === moduleId);
        if (!mod)
          throw new YamlTestError(`module "${moduleId}" not found in modules/*.module.yaml`);
        const provided = (rec.parameters ?? {}) as Record<string, string>;
        const savedParams = { ...params };
        for (const p of mod.parameters) {
          if (provided[p.name] !== undefined) params[p.name] = String(provided[p.name]);
          else if (p.default !== undefined) params[p.name] = p.default;
          else throw new YamlTestError(`module "${moduleId}" needs parameter "${p.name}"`);
        }
        try {
          for (const [i, s] of mod.before.entries()) await runOne(s, `${path}.module.before[${i}]`);
          for (const [i, s] of mod.steps.entries()) await runOne(s, `${path}.module[${i}]`);
          for (const [i, s] of mod.after.entries()) await runOne(s, `${path}.module.after[${i}]`);
        } finally {
          for (const key of Object.keys(params)) delete params[key];
          Object.assign(params, savedParams);
        }
        return `module "${moduleId}" completed`;
      }
      case "fileUpload": {
        const locator = await resolveLocator(locatorOf(args));
        const file = asString(args, "path") || asString(args, "file");
        if (!file) throw new YamlTestError("fileUpload needs a path inside the project");
        const full = resolveInside(options.projectDir, file);
        if (!existsSync(full)) throw new YamlTestError(`fileUpload file not found: ${file}`);
        await locator.setInputFiles(full, { timeout });
        return `uploaded ${file}`;
      }
      case "accessibilityCheck": {
        const report = await auditPage(page);
        findings.push(...report.findings);
        const confirmed = report.findings.filter((f) => f.category === "accessibility-confirmed");
        activity.push(
          `accessibility audit at ${page.url()}: ${report.violations.length} axe violation rule(s), ${report.incomplete.length} advisory, ${report.coverageGaps.length} coverage gap(s)`,
        );
        if (confirmed.length && rec.failOnViolation !== false)
          throw new YamlTestError(
            `accessibility: ${confirmed.length} confirmed issue(s) — ${confirmed.map((f) => f.title).join("; ")}`,
          );
        return `accessibility audit done (${report.findings.length} finding(s) recorded)`;
      }
      default:
        throw new YamlTestError(`step action "${step.action}" is not implemented`);
    }
  };

  /** Programmed act: keyword-match the goal to a safe element, else fail honestly. */
  const programmedAct = async (goal: string): Promise<string> => {
    const tokens = goal
      .toLowerCase()
      .replace(/[^a-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter(
        (t) =>
          t.length > 2 &&
          !["the", "and", "with", "into", "click", "open", "check", "that", "page"].includes(t),
      );
    const candidates = await page
      .evaluate(() => {
        const els = [
          ...document.querySelectorAll("a, button, input, textarea, select, [role='button']"),
        ];
        return els.flatMap((el, index) => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return [];
          const input = el as HTMLInputElement;
          const label =
            el.getAttribute("aria-label")?.trim() ||
            (input.id
              ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent?.trim()
              : "") ||
            input.placeholder?.trim() ||
            (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
          return label
            ? [{ index, label, tag: el.tagName.toLowerCase(), type: input.type ?? "" }]
            : [];
        });
      })
      .catch(() => [] as { index: number; label: string; tag: string; type: string }[]);
    const scored = candidates
      .map((c) => ({
        c,
        score: tokens.filter((t) => c.label.toLowerCase().includes(t)).length,
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    const best = scored[0]?.c;
    if (!best) {
      throw new YamlTestError(
        `act goal ${JSON.stringify(truncate(goal, 100))}: no matching element found by programmed exploration (no LLM planner is configured for YAML runs)`,
      );
    }
    if (isDestructiveLabel(best.label)) {
      throw new YamlTestError(
        `act goal matched destructive element "${best.label}"; refusing to press it`,
      );
    }
    const locator = page
      .locator("a, button, input, textarea, select, [role='button']")
      .nth(best.index);
    if (best.tag === "input" || best.tag === "textarea") {
      const quoted = goal
        .match(/"([^"]{1,80})"|'([^']{1,80})'/)
        ?.slice(1)
        .find(Boolean);
      await locator.fill(quoted ?? "QA test", { timeout: stepTimeout });
      return `act (programmed): typed into "${best.label}"`;
    }
    await locator.click({ timeout: stepTimeout });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
    return `act (programmed): clicked "${best.label}", now at ${page.url()}`;
  };

  let stepIndex = 0;
  const runOne = async (step: YamlStep, path: string): Promise<boolean> => {
    const index = stepIndex++;
    const label =
      step.description ?? `${step.action} ${truncate(JSON.stringify(step.args ?? ""), 80)}`;
    const stepStarted = Date.now();
    const retries = Math.max(0, Math.min(step.retries ?? 0, 3));
    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        if (Date.now() > deadline) throw new YamlTestError("test run timed out");
        const detail = await execStep(step, path);
        stepResults.push({
          index,
          action: step.action,
          label,
          status: "passed",
          detail: attempt ? `${detail} (attempt ${attempt + 1})` : detail,
          durationMs: Date.now() - stepStarted,
        });
        return true;
      } catch (e) {
        lastError = e instanceof Error ? e : new Error(String(e));
        if (attempt < retries)
          activity.push(`step ${path} failed (${truncate(lastError.message, 120)}); retrying`);
      }
    }
    const soft = step.soft === true;
    if (soft) softFailures += 1;
    stepResults.push({
      index,
      action: step.action,
      label,
      status: soft ? "soft-failed" : "failed",
      detail: truncate(lastError?.message ?? "failed", 500),
      durationMs: Date.now() - stepStarted,
    });
    if (!soft && !hardFailure) hardFailure = lastError?.message ?? "step failed";
    return soft;
  };

  const accessibilityMode = test.mode === "accessibility" || test.labels.includes("accessibility");
  const visitedStates = new Set<string>();

  try {
    // Open the test URL first (unless the first step navigates itself).
    const first = test.before[0] ?? test.steps[0];
    if (first?.action !== "navigate") {
      await runOne({ action: "navigate", args: verdict.url }, "open");
    }
    let ok = !hardFailure;
    if (ok) {
      for (const [i, s] of test.before.entries()) {
        if (!(await runOne(s, `before[${i}]`))) {
          ok = false;
          break;
        }
        visitedStates.add(page.url());
      }
    }
    if (ok) {
      for (const [i, s] of test.steps.entries()) {
        if (!(await runOne(s, `steps[${i}]`))) {
          ok = false;
          break;
        }
        visitedStates.add(page.url());
        if (accessibilityMode && s.action === "navigate") {
          await runOne(
            { action: "accessibilityCheck", args: { failOnViolation: false } },
            `steps[${i}].a11y`,
          );
        }
      }
    }
    if (accessibilityMode && ok) {
      await runOne(
        { action: "accessibilityCheck", args: { failOnViolation: false } },
        "accessibility-final",
      );
      activity.push(
        `accessibility mode: audited visited state(s): ${[...visitedStates].join(", ") || page.url()}`,
      );
    }
    // Teardown always runs; its failures are recorded but do not mask the result.
    for (const [i, s] of test.after.entries()) {
      const before = hardFailure;
      await runOne(s, `after[${i}]`);
      if (!before && hardFailure && ok) {
        // teardown failure fails the test only when everything else passed
      }
    }
  } catch (e) {
    hardFailure ??= e instanceof Error ? e.message : String(e);
  } finally {
    const videoHandle = options.recordVideo ? page.video() : null;
    await context.close().catch(() => undefined);
    if (videoHandle) {
      try {
        video = await videoHandle.path();
      } catch {
        video = null;
      }
    }
    await browser.close().catch(() => undefined);
  }

  if (consoleErrors.length || networkErrors.length) {
    activity.push(
      `captured ${consoleErrors.length} console error(s), ${networkErrors.length} failed network request(s)`,
    );
  }
  if (hardFailure) {
    const f = evidenceFinding({
      title: `YAML test "${test.id}" failed`,
      severity: "medium",
      area: "YAML test",
      description: hardFailure,
      repro: stepResults.map((s, i) => `${i + 1}. [${s.status}] ${s.label}`).join("\n"),
      expected: test.description || `Test ${test.id} passes`,
      actual: hardFailure,
      evidence: `Run of ${test.path} against ${verdict.url}; ${stepResults.length} step(s).`,
    });
    f.classification = /locator not found|module .* not found|authLoad|template/.test(hardFailure)
      ? "test-authorship"
      : /Chromium|timed out|navigation/.test(hardFailure)
        ? "infrastructure"
        : "application";
    f.reproduction = "unconfirmed";
    findings.push(f);
    return finish("failed", hardFailure);
  }
  if (softFailures > 0) return finish("failed", `${softFailures} soft assertion(s) failed`);
  return finish("passed");
}

/** Run tests with bounded parallelism; quarantined tests are skipped, not run. */
export async function runYamlTests(
  tests: YamlTestFile[],
  options: YamlRunOptions & { parallelism?: number; quarantinedIds?: Set<string> },
): Promise<YamlTestResult[]> {
  const limit = Math.max(1, Math.min(options.parallelism ?? 2, 8));
  const results: YamlTestResult[] = new Array(tests.length);
  let next = 0;
  const worker = async () => {
    while (next < tests.length) {
      const i = next++;
      const test = tests[i] as YamlTestFile;
      if (options.quarantinedIds?.has(test.id)) {
        results[i] = {
          testId: test.id,
          path: test.path,
          status: "skipped",
          durationMs: 0,
          steps: [],
          activity: ["quarantined: skipped, does not block the run"],
          consoleErrors: [],
          networkErrors: [],
          findings: [],
          video: null,
        };
        continue;
      }
      results[i] = await runYamlTest(test, options);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tests.length || 1) }, worker));
  return results;
}
