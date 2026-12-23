import { Effect, Schema } from "effect";
import { ApiError } from "./errors.js";

/**
 * Request/response schemas (Effect Schema). Request bodies are decoded
 * strictly: enum fields are Literals, booleans must be booleans, strings are
 * length-bounded per field, and unknown keys are rejected — a malformed
 * value is a 400, never silently coerced into a different meaning.
 * Session/provider responses are decoded before being sent, so a shape
 * drift fails loudly server-side instead of reaching the web app.
 */

const bounded = (max: number) => Schema.String.pipe(Schema.check(Schema.isMaxLength(max)));
const optStr = (max: number) => Schema.optional(bounded(max));

const PlatformSchema = Schema.Literals(["Web", "iOS", "Android", "macOS"]);
const SeveritySchema = Schema.Literals(["critical", "high", "medium", "low"]);
const TestCaseStatusSchema = Schema.Literals(["untested", "pass", "fail", "blocked"]);
const FindingStatusSchema = Schema.Literals(["open", "quarantined", "resolved"]);
const KnowledgeGroupSchema = Schema.Literals(["Product", "Engineering"]);
/** Explore, or Accessibility (axe-core audit briefs); anything else is a bad request. */
const ModeSchema = Schema.Literals(["Explore", "Accessibility"]);

const CHECKLIST_KEYS = ["workspace", "rules", "knowledge", "session", "report"] as const;

export const CreateSessionBody = Schema.Struct({
  prompt: optStr(10_000),
  platform: Schema.optional(PlatformSchema),
  mode: Schema.optional(ModeSchema),
  providerId: optStr(200),
  model: optStr(200),
  charter: optStr(10_000),
  script: optStr(100_000),
});
export const MessageBody = Schema.Struct({ text: optStr(10_000) });
export const CredentialsBody = Schema.Struct({
  username: optStr(200),
  password: optStr(10_000),
});
export const TestCaseBody = Schema.Struct({
  status: Schema.optional(TestCaseStatusSchema),
  note: optStr(2_000),
});
export const MetaBody = Schema.Struct({
  charter: optStr(10_000),
  notes: optStr(50_000),
  script: optStr(100_000),
});
export const FindingBody = Schema.Struct({
  title: optStr(500),
  severity: Schema.optional(SeveritySchema),
  area: optStr(200),
  description: optStr(10_000),
  repro: optStr(10_000),
  expected: optStr(10_000),
  actual: optStr(10_000),
  evidence: optStr(10_000),
});
export const FindingStatusBody = Schema.Struct({ status: FindingStatusSchema });
export const CreateProviderBody = Schema.Struct({
  name: optStr(200),
  baseUrl: optStr(2_048),
  model: optStr(200),
  apiKey: optStr(10_000),
});
export const UpdateProviderBody = Schema.Struct({
  name: optStr(200),
  baseUrl: optStr(2_048),
  model: optStr(200),
  command: optStr(500),
  apiKey: optStr(10_000),
});
export const ActiveProviderBody = Schema.Struct({
  providerId: optStr(200),
  model: optStr(200),
});
export const SettingsBody = Schema.Struct({
  name: optStr(200),
  email: optStr(320),
  workspace: optStr(200),
  role: optStr(200),
  workspaces: Schema.optional(Schema.Array(bounded(200))),
});
/** Only the five checklist keys the web app knows, each a real boolean. */
export const ChecklistBody = Schema.Struct({
  workspace: Schema.optional(Schema.Boolean),
  rules: Schema.optional(Schema.Boolean),
  knowledge: Schema.optional(Schema.Boolean),
  session: Schema.optional(Schema.Boolean),
  report: Schema.optional(Schema.Boolean),
});
export const CreateRuleBody = Schema.Struct({
  name: optStr(200),
  group: optStr(100),
  description: optStr(2_000),
});
export const ToggleRuleBody = Schema.Struct({ enabled: Schema.Boolean });
export const CreateKnowledgeBody = Schema.Struct({
  group: Schema.optional(KnowledgeGroupSchema),
  title: optStr(500),
  body: optStr(20_000),
});

/** Decode a request body; `requiredMessage` preserves the v1 error text. */
type AnySchema = Schema.Constraint & { readonly DecodingServices: never };

export const decodeBody = <S extends AnySchema>(
  schema: S,
  raw: unknown,
  requiredMessage?: string,
): Effect.Effect<S["Type"], ApiError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(raw),
    catch: () => new ApiError(400, requiredMessage ?? "invalid request body"),
  });

// --- Response / stored schemas ----------------------------------------------

const StepToolSchema = Schema.Literals([
  "navigate",
  "type",
  "click",
  "assert",
  "wait",
  "scroll",
  "screenshot",
  "select",
  "check",
]);
/**
 * Agent tooling fields are optional so legacy db.json steps (label/detail
 * only) still decode; new steps carry action/tool/target/value/result.
 * `value` for sensitive fields is only ever the mask "••••••••".
 */
const StepSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.String,
  status: Schema.Literals(["pending", "running", "done", "failed"]),
  at: Schema.NullOr(Schema.String),
  action: optStr(10_000),
  tool: Schema.optional(StepToolSchema),
  target: optStr(10_000),
  value: optStr(10_000),
  result: optStr(10_000),
  offsetMs: Schema.optional(Schema.Number),
  problem: Schema.optional(Schema.Boolean),
});
const ConsoleLogSchema = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  level: bounded(50),
  text: bounded(10_000),
  offsetMs: Schema.Number,
});
const NetworkLogSchema = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  method: bounded(20),
  url: bounded(10_000),
  status: Schema.NullOr(Schema.Number),
  durationMs: Schema.Number,
  offsetMs: Schema.Number,
});
const FindingSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  severity: SeveritySchema,
  area: Schema.String,
  description: Schema.String,
  repro: Schema.String,
  expected: Schema.String,
  actual: Schema.String,
  evidence: Schema.String,
  status: FindingStatusSchema,
  classification: Schema.optional(
    Schema.Literals(["application", "test-authorship", "test-setup", "infrastructure"]),
  ),
  reproduction: Schema.optional(Schema.Literals(["confirmed", "unconfirmed", "not-reproduced"])),
  category: optStr(200),
});
const TestCaseSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: TestCaseStatusSchema,
  note: Schema.String,
  // Optional so legacy test cases without a kind still decode.
  kind: Schema.optional(
    Schema.Literals([
      "main-flow",
      "sign-in",
      "invalid-input",
      "empty-state",
      "double-submit",
      "console-network",
      "generic",
    ]),
  ),
  // Optional so legacy test cases without finding links still decode.
  linkedFindingIds: Schema.optional(
    Schema.Array(bounded(200)).pipe(Schema.check(Schema.isMaxLength(1_000))),
  ),
});
const MessageSchema = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(["user", "agent"]),
  text: Schema.String,
  at: Schema.String,
});
export const SessionSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  prompt: Schema.String,
  platform: PlatformSchema,
  mode: Schema.String,
  status: Schema.Literals(["running", "completed", "failed"]),
  simulated: Schema.Boolean,
  providerName: Schema.String,
  model: Schema.String,
  seed: Schema.optional(Schema.Boolean),
  workspace: Schema.optional(bounded(200)),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  durationSec: Schema.Number,
  charter: Schema.String,
  notes: Schema.String,
  script: Schema.String,
  steps: Schema.Array(StepSchema),
  testCases: Schema.Array(TestCaseSchema),
  findings: Schema.Array(FindingSchema),
  messages: Schema.Array(MessageSchema),
  summary: Schema.String,
  targetUrl: optStr(10_000),
  runMode: Schema.optional(Schema.Literals(["real", "simulated"])),
  video: Schema.optional(
    Schema.NullOr(Schema.Struct({ url: bounded(1_000), durationSec: Schema.Number })),
  ),
  consoleLogs: Schema.optional(Schema.Array(ConsoleLogSchema)),
  networkLogs: Schema.optional(Schema.Array(NetworkLogSchema)),
});
export const ProviderSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["simulated", "custom", "cli"]),
  name: Schema.String,
  baseUrl: Schema.String,
  model: Schema.String,
  command: Schema.String,
  apiKeySet: Schema.Boolean,
  installed: Schema.NullOr(Schema.Boolean),
  builtin: Schema.Boolean,
});
export const RuleSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  group: Schema.String,
  description: Schema.String,
  enabled: Schema.Boolean,
});
export const KnowledgeSchema = Schema.Struct({
  id: Schema.String,
  group: KnowledgeGroupSchema,
  title: Schema.String,
  body: Schema.String,
});
export const SettingsSchema = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  workspace: Schema.String,
  role: Schema.String,
  workspaces: Schema.optional(Schema.Array(bounded(200))),
});
export const WorkspaceBody = Schema.Struct({ name: optStr(200) });

/**
 * Full legacy db.json shape (M4): every entity, settings, checklist and
 * rules/knowledge decoded before import; provider apiKey stays optional.
 * Array sizes are capped so a hostile/corrupt file cannot balloon memory.
 */
const capped = <S extends AnySchema>(schema: S, max: number) =>
  Schema.Array(schema).pipe(Schema.check(Schema.isMaxLength(max)));

const StoredProviderSchema = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["simulated", "custom", "cli"]),
  name: Schema.String,
  baseUrl: Schema.String,
  model: Schema.String,
  command: Schema.String,
  apiKey: Schema.optional(Schema.String),
  apiKeySet: Schema.Boolean,
  installed: Schema.NullOr(Schema.Boolean),
  builtin: Schema.Boolean,
});
const StoredSessionSchema = Schema.Struct({
  ...SessionSchema.fields,
  steps: capped(StepSchema, 1_000),
  testCases: capped(TestCaseSchema, 1_000),
  findings: capped(FindingSchema, 1_000),
  messages: capped(MessageSchema, 10_000),
  consoleLogs: Schema.optional(capped(ConsoleLogSchema, 500)),
  networkLogs: Schema.optional(capped(NetworkLogSchema, 500)),
  // Internal local filename only; never part of the API SessionSchema.
  videoPath: Schema.optional(Schema.NullOr(bounded(500))),
});
export const StoredDbSchema = Schema.Struct({
  // v5 collections; legacy files predate them, so they stay optional/loose.
  testRuns: Schema.optional(Schema.Array(Schema.Unknown)),
  schedules: Schema.optional(Schema.Array(Schema.Unknown)),
  quarantinedTestIds: Schema.optional(Schema.Array(Schema.String)),
  providers: capped(StoredProviderSchema, 1_000),
  activeProviderId: Schema.String,
  sessions: capped(StoredSessionSchema, 10_000),
  rules: capped(RuleSchema, 10_000),
  knowledge: capped(KnowledgeSchema, 10_000),
  settings: SettingsSchema,
  checklist: Schema.Record(Schema.String, Schema.Boolean).pipe(
    Schema.check(
      Schema.makeFilter(
        (record: Record<string, boolean>) =>
          Object.keys(record).every((key) => (CHECKLIST_KEYS as readonly string[]).includes(key)) ||
          "unknown checklist key",
      ),
    ),
  ),
});

/** Validate an outgoing payload against its schema before sending it. */
export const checked = <S extends AnySchema>(
  schema: S,
  value: S["Type"],
): Effect.Effect<S["Type"], ApiError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(schema, { onExcessProperty: "error" })(value),
    catch: () => new ApiError(500, "internal error"),
  });
