import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import { Schema } from "effect";
import { parse as parseYaml } from "yaml";

/**
 * Fharentic YAML test format (tests/*.test.yaml, modules/*.module.yaml).
 *
 * A step is a one-key mapping `{ <action>: <args> }` plus optional sibling
 * options (`soft`, `timeout`, `retries`, `description`). Args are a string
 * shorthand or a mapping. Unknown/unsupported actions are rejected at parse
 * time with a clear message — never silently skipped.
 */

const SUPPORTED_ACTIONS = [
  "act",
  "assert",
  "assertVisually",
  "extract",
  "click",
  "doubleClick",
  "rightClick",
  "hover",
  "focus",
  "blur",
  "dragAndDrop",
  "type",
  "select",
  "press",
  "keyDown",
  "keyUp",
  "copy",
  "paste",
  "scroll",
  "navigate",
  "newTab",
  "switchTab",
  "closeTab",
  "goBack",
  "goForward",
  "refresh",
  "dialog",
  "wait",
  "waitForUrl",
  "waitForUrlNotToMatch",
  "checkPageContains",
  "checkPageDoesNotContain",
  "checkElement",
  "checkElementAttribute",
  "checkElementContent",
  "checkElementName",
  "checkElementStyle",
  "request",
  "graphqlRequest",
  "mock",
  "removeRouteMock",
  "recordRequests",
  "getRecordedRequests",
  "header",
  "cookie",
  "localStorage",
  "authSave",
  "authLoad",
  "visualDiff",
  "offline",
  "online",
  "javascript",
  "if",
  "module",
  "fileUpload",
  "accessibilityCheck",
  "screenshot",
] as const;
type StepAction = (typeof SUPPORTED_ACTIONS)[number];

/** Named in the Momentic docs but not built here; rejected loudly. */
const UNSUPPORTED_ACTIONS: Record<string, string> = {
  registerRequestListener:
    "registerRequestListener is not available yet; use recordRequests + getRecordedRequests",
  awaitListener: "awaitListener is not available yet; use recordRequests + getRecordedRequests",
};

export type LocatorSpec =
  | string
  | {
      role?: string;
      name?: string;
      label?: string;
      text?: string;
      placeholder?: string;
      testId?: string;
      css?: string;
      context?: LocatorSpec;
      nth?: number;
      exact?: boolean;
    };

export interface YamlStep {
  action: StepAction;
  args: unknown;
  soft?: boolean;
  timeout?: number;
  retries?: number;
  description?: string;
}

interface YamlParameter {
  name: string;
  default?: string;
  description?: string;
}

export interface YamlTestFile {
  fileType: "fharentic/test/v1" | "fharentic/module/v1";
  id: string;
  url?: string;
  description: string;
  labels: string[];
  /** Source paths this test covers (test-selection mapping). */
  paths: string[];
  mode?: string;
  parameters: YamlParameter[];
  env: Record<string, string>;
  before: YamlStep[];
  steps: YamlStep[];
  after: YamlStep[];
  /** Absolute file path; `path` is project-relative for display. */
  file: string;
  path: string;
}

export class YamlTestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YamlTestError";
  }
}

// --- Effect Schema validation ------------------------------------------------

const strMap = Schema.Record(Schema.String, Schema.String);
const ParameterSchema = Schema.Struct({
  name: Schema.String,
  default: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
});
const RawFileSchema = Schema.Struct({
  fileType: Schema.Literals(["fharentic/test/v1", "fharentic/module/v1"]),
  id: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  labels: Schema.optional(Schema.Array(Schema.String)),
  paths: Schema.optional(Schema.Array(Schema.String)),
  mode: Schema.optional(Schema.String),
  parameters: Schema.optional(
    Schema.Union([Schema.Array(ParameterSchema), Schema.Record(Schema.String, Schema.String)]),
  ),
  env: Schema.optional(strMap),
  before: Schema.optional(Schema.Array(Schema.Unknown)),
  steps: Schema.optional(Schema.Array(Schema.Unknown)),
  after: Schema.optional(Schema.Array(Schema.Unknown)),
});

const STEP_OPTIONS = new Set(["soft", "timeout", "retries", "description"]);

export function parseStep(raw: unknown, where: string): YamlStep {
  if (typeof raw === "string") {
    // Bare string step = act goal shorthand.
    return { action: "act", args: raw };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new YamlTestError(`${where}: step must be a mapping like "- click: Sign In"`);
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  const actionEntries = entries.filter(([k]) => !STEP_OPTIONS.has(k));
  if (actionEntries.length !== 1) {
    throw new YamlTestError(
      `${where}: step must have exactly one action key (got ${
        actionEntries.map(([k]) => k).join(", ") || "none"
      })`,
    );
  }
  const [action, args] = actionEntries[0] as [string, unknown];
  if (action in UNSUPPORTED_ACTIONS) {
    throw new YamlTestError(`${where}: ${UNSUPPORTED_ACTIONS[action]}`);
  }
  if (!(SUPPORTED_ACTIONS as readonly string[]).includes(action)) {
    throw new YamlTestError(
      `${where}: unknown step action "${action}". Supported: ${SUPPORTED_ACTIONS.join(", ")}`,
    );
  }
  const opts = Object.fromEntries(entries.filter(([k]) => STEP_OPTIONS.has(k)));
  if (opts.soft !== undefined && typeof opts.soft !== "boolean")
    throw new YamlTestError(`${where}: soft must be true/false`);
  if (opts.timeout !== undefined && typeof opts.timeout !== "number")
    throw new YamlTestError(`${where}: timeout must be a number of milliseconds`);
  if (opts.retries !== undefined && typeof opts.retries !== "number")
    throw new YamlTestError(`${where}: retries must be a number`);
  return {
    action: action as StepAction,
    args,
    ...(opts.soft !== undefined ? { soft: opts.soft as boolean } : {}),
    ...(opts.timeout !== undefined ? { timeout: opts.timeout as number } : {}),
    ...(opts.retries !== undefined ? { retries: opts.retries as number } : {}),
    ...(opts.description !== undefined ? { description: String(opts.description) } : {}),
  };
}

const parseSteps = (raw: readonly unknown[] | undefined, where: string): YamlStep[] =>
  (raw ?? []).map((s, i) => parseStep(s, `${where}[${i}]`));

/** Parse + validate one YAML test/module file's text. Throws YamlTestError. */
export function parseYamlTest(text: string, file: string, projectDir: string): YamlTestFile {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (e) {
    throw new YamlTestError(
      `${relative(projectDir, file)}: invalid YAML — ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`,
    );
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new YamlTestError(`${relative(projectDir, file)}: file must be a YAML mapping`);
  }
  let decoded: typeof RawFileSchema.Type;
  try {
    decoded = Schema.decodeUnknownSync(RawFileSchema, { onExcessProperty: "error" })(raw);
  } catch {
    const keys = Object.keys(raw as Record<string, unknown>);
    const allowed = [
      "fileType",
      "id",
      "url",
      "description",
      "labels",
      "paths",
      "mode",
      "parameters",
      "env",
      "before",
      "steps",
      "after",
    ];
    const unknown = keys.filter((k) => !allowed.includes(k));
    throw new YamlTestError(
      `${relative(projectDir, file)}: invalid test file — fileType must be ` +
        `"fharentic/test/v1" or "fharentic/module/v1", labels/paths are string lists` +
        (unknown.length ? `; unknown keys: ${unknown.join(", ")}` : ""),
    );
  }
  const fallbackId = basename(file).replace(/\.(test|module)\.ya?ml$/, "");
  const parameters: YamlParameter[] = Array.isArray(decoded.parameters)
    ? decoded.parameters.map((p) => ({ ...p }))
    : Object.entries(decoded.parameters ?? {}).map(([name, def]) => ({ name, default: def }));
  const steps = parseSteps(decoded.steps, "steps");
  if (decoded.fileType === "fharentic/test/v1" && steps.length === 0) {
    throw new YamlTestError(`${relative(projectDir, file)}: a test needs at least one step`);
  }
  return {
    fileType: decoded.fileType,
    id: decoded.id?.trim() || fallbackId,
    ...(decoded.url ? { url: decoded.url } : {}),
    description: decoded.description ?? "",
    labels: [...(decoded.labels ?? [])],
    paths: [...(decoded.paths ?? [])],
    ...(decoded.mode ? { mode: decoded.mode } : {}),
    parameters,
    env: { ...(decoded.env ?? {}) },
    before: parseSteps(decoded.before, "before"),
    steps,
    after: parseSteps(decoded.after, "after"),
    file,
    path: relative(projectDir, file),
  };
}

// --- Discovery -----------------------------------------------------------------

const walk = (dir: string, depth = 0): string[] => {
  if (depth > 6 || !existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, depth + 1));
    else if (entry.isFile()) out.push(full);
  }
  return out;
};

/** Minimal glob: `*` within a segment, `**` across segments. */
export function globMatch(pattern: string, path: string): boolean {
  const esc = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  // Tokenize so `**/` also matches zero directories (tests/**/*.test.yaml
  // must match tests/a.test.yaml) and a trailing `/**` matches the dir itself.
  let re = "";
  let i = 0;
  while (i < pattern.length) {
    if (pattern.startsWith("**/", i)) {
      re += "(?:.*/)?";
      i += 3;
    } else if (pattern.startsWith("/**", i) && i + 3 === pattern.length) {
      re += "(?:/.*)?";
      i += 3;
    } else if (pattern.startsWith("**", i)) {
      re += ".*";
      i += 2;
    } else if (pattern[i] === "*") {
      re += "[^/]*";
      i += 1;
    } else {
      re += esc(pattern[i] as string);
      i += 1;
    }
  }
  return new RegExp(`^${re}$`).test(path);
}

export interface DiscoveredTests {
  tests: YamlTestFile[];
  modules: YamlTestFile[];
  /** Files that failed to parse, with the error (never hidden). */
  errors: { path: string; error: string }[];
}

export function discoverTests(
  projectDir: string,
  config?: FharenticConfig | null,
): DiscoveredTests {
  const include = config?.include?.length ? config.include : ["tests/**/*.test.yaml"];
  const exclude = config?.exclude ?? [];
  const files = walk(projectDir).filter((f) => /\.(test|module)\.ya?ml$/.test(f));
  const tests: YamlTestFile[] = [];
  const modules: YamlTestFile[] = [];
  const errors: { path: string; error: string }[] = [];
  for (const file of files.sort()) {
    const rel = relative(projectDir, file).split(sep).join("/");
    const isModule = /\.module\.ya?ml$/.test(file);
    if (!isModule) {
      if (!include.some((p) => globMatch(p, rel))) continue;
      if (exclude.some((p) => globMatch(p, rel))) continue;
    }
    try {
      const parsed = parseYamlTest(readFileSync(file, "utf8"), file, projectDir);
      (parsed.fileType === "fharentic/module/v1" ? modules : tests).push(parsed);
    } catch (e) {
      errors.push({ path: rel, error: e instanceof Error ? e.message : String(e) });
    }
  }
  const dup = tests.find((t, i) => tests.findIndex((x) => x.id === t.id) !== i);
  if (dup) errors.push({ path: dup.path, error: `duplicate test id "${dup.id}"` });
  return { tests, modules, errors };
}

// --- Project config (fharentic.config.yaml) ------------------------------------

export interface FharenticConfig {
  environments: Record<
    string,
    { baseUrl?: string; variables?: Record<string, string>; secrets?: string[] }
  >;
  targets: Record<
    string,
    {
      environment?: string;
      labels?: string[];
      viewport?: { width: number; height: number };
      userAgent?: string;
      locale?: string;
    }
  >;
  browser: { headless?: boolean; channel?: string };
  ai: { provider?: string; model?: string };
  include: string[];
  exclude: string[];
  defaultEnvironment?: string;
  file: string | null;
}

const ConfigSchema = Schema.Struct({
  fileType: Schema.optional(Schema.Literal("fharentic/config/v1")),
  defaultEnvironment: Schema.optional(Schema.String),
  environments: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        baseUrl: Schema.optional(Schema.String),
        variables: Schema.optional(strMap),
        secrets: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
  ),
  targets: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        environment: Schema.optional(Schema.String),
        labels: Schema.optional(Schema.Array(Schema.String)),
        viewport: Schema.optional(Schema.Struct({ width: Schema.Number, height: Schema.Number })),
        userAgent: Schema.optional(Schema.String),
        locale: Schema.optional(Schema.String),
      }),
    ),
  ),
  browser: Schema.optional(
    Schema.Struct({
      headless: Schema.optional(Schema.Boolean),
      channel: Schema.optional(Schema.String),
    }),
  ),
  ai: Schema.optional(
    Schema.Struct({
      provider: Schema.optional(Schema.String),
      model: Schema.optional(Schema.String),
    }),
  ),
  include: Schema.optional(Schema.Array(Schema.String)),
  exclude: Schema.optional(Schema.Array(Schema.String)),
});

/** Load fharentic.config.yaml from the project dir; null when absent. */
export function loadConfig(projectDir: string): FharenticConfig | null {
  const file = join(projectDir, "fharentic.config.yaml");
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = parseYaml(readFileSync(file, "utf8"));
  } catch (e) {
    throw new YamlTestError(
      `fharentic.config.yaml: invalid YAML — ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`,
    );
  }
  let decoded: typeof ConfigSchema.Type;
  try {
    decoded = Schema.decodeUnknownSync(ConfigSchema, { onExcessProperty: "error" })(raw ?? {});
  } catch {
    throw new YamlTestError(
      "fharentic.config.yaml: invalid config — expected environments/targets/browser/ai/include/exclude (see fharentic.config.example.yaml)",
    );
  }
  return {
    environments: Object.fromEntries(
      Object.entries(decoded.environments ?? {}).map(([k, v]) => [
        k,
        {
          ...(v.baseUrl ? { baseUrl: v.baseUrl } : {}),
          ...(v.variables ? { variables: { ...v.variables } } : {}),
          ...(v.secrets ? { secrets: [...v.secrets] } : {}),
        },
      ]),
    ),
    targets: Object.fromEntries(
      Object.entries(decoded.targets ?? {}).map(([k, v]) => [
        k,
        {
          ...(v.environment ? { environment: v.environment } : {}),
          ...(v.labels ? { labels: [...v.labels] } : {}),
          ...(v.viewport ? { viewport: { ...v.viewport } } : {}),
          ...(v.userAgent ? { userAgent: v.userAgent } : {}),
          ...(v.locale ? { locale: v.locale } : {}),
        },
      ]),
    ),
    browser: { ...(decoded.browser ?? {}) },
    ai: { ...(decoded.ai ?? {}) },
    include: [...(decoded.include ?? [])],
    exclude: [...(decoded.exclude ?? [])],
    ...(decoded.defaultEnvironment ? { defaultEnvironment: decoded.defaultEnvironment } : {}),
    file,
  };
}

/**
 * Env precedence (lowest → highest): config environment variables, test file
 * `env:`, process environment, explicit run overrides. Secrets are read from
 * the process environment by name only — values never come from the repo.
 */
export function resolveEnv(input: {
  config?: FharenticConfig | null;
  environment?: string;
  testEnv?: Record<string, string>;
  overrides?: Record<string, string>;
  processEnv?: NodeJS.ProcessEnv;
}): { env: Record<string, string>; baseUrl: string | null; environment: string | null } {
  const proc = input.processEnv ?? process.env;
  const envName =
    input.environment ??
    input.config?.defaultEnvironment ??
    (input.config && Object.keys(input.config.environments).length === 1
      ? Object.keys(input.config.environments)[0]
      : undefined);
  const cfgEnv = envName ? input.config?.environments[envName] : undefined;
  if (input.environment && input.config && !cfgEnv) {
    throw new YamlTestError(
      `environment "${input.environment}" is not defined in fharentic.config.yaml`,
    );
  }
  const env: Record<string, string> = { ...(cfgEnv?.variables ?? {}), ...(input.testEnv ?? {}) };
  // The process environment wins and is fully visible to {{ env.X }}
  // templating (it is the operator's own shell environment, local only).
  for (const [key, value] of Object.entries(proc)) {
    if (value !== undefined) env[key] = value;
  }
  Object.assign(env, input.overrides ?? {});
  return { env, baseUrl: cfgEnv?.baseUrl ?? null, environment: envName ?? null };
}

// --- Templating ------------------------------------------------------------------

/**
 * `{{ env.X }}`, `{{ params.x }}`, `{{ vars.x }}` and bare `{{ x }}`
 * (extracted vars). A missing value is a clear error, not an empty string.
 */
export function renderTemplate(
  value: string,
  ctx: {
    env: Record<string, string>;
    params: Record<string, string>;
    vars: Record<string, string>;
  },
): string {
  return value.replace(/\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/g, (_m, expr: string) => {
    const [head, ...rest] = expr.split(".");
    const key = rest.join(".");
    const found =
      head === "env"
        ? ctx.env[key]
        : head === "params"
          ? ctx.params[key]
          : head === "vars"
            ? ctx.vars[key]
            : (ctx.vars[expr] ?? ctx.params[expr] ?? ctx.env[expr]);
    if (found === undefined) {
      throw new YamlTestError(
        `template {{ ${expr} }} has no value — set it in env/parameters or extract it first`,
      );
    }
    return found;
  });
}

/** Deep-render every string in step args. */
export function renderArgs(
  args: unknown,
  ctx: {
    env: Record<string, string>;
    params: Record<string, string>;
    vars: Record<string, string>;
  },
): unknown {
  if (typeof args === "string") return renderTemplate(args, ctx);
  if (Array.isArray(args)) return args.map((a) => renderArgs(a, ctx));
  if (args !== null && typeof args === "object") {
    return Object.fromEntries(
      Object.entries(args as Record<string, unknown>).map(([k, v]) => [k, renderArgs(v, ctx)]),
    );
  }
  return args;
}

/** Resolve a path that must stay inside the project dir. */
export function resolveInside(projectDir: string, rel: string): string {
  const full = resolve(projectDir, rel);
  if (full !== resolve(projectDir) && !full.startsWith(resolve(projectDir) + sep)) {
    throw new YamlTestError(`path escapes the project directory: ${rel}`);
  }
  return full;
}

export const projectDirFromEnv = (serverRoot: string): string =>
  process.env.FHARENTIC_PROJECT_DIR ?? resolve(serverRoot, "..", "..");
