import { Effect, Schema } from "effect";
import { ApiError } from "./errors.js";

/**
 * Request/response schemas (Effect Schema). Request bodies are decoded with
 * these; a decode failure becomes a 400 `{ error }`, using the endpoint's
 * original required-field message where one existed. Session and provider
 * responses are decoded against their schemas before being sent, so a shape
 * drift fails loudly server-side instead of reaching the web app.
 */

const optStr = Schema.optional(Schema.String);

export const CreateSessionBody = Schema.Struct({
  prompt: optStr,
  platform: optStr,
  mode: optStr,
  providerId: optStr,
  charter: optStr,
  script: optStr,
});
export const MessageBody = Schema.Struct({ text: optStr });
export const TestCaseBody = Schema.Struct({ status: optStr, note: optStr });
export const MetaBody = Schema.Struct({
  charter: optStr,
  notes: optStr,
  script: optStr,
});
export const FindingBody = Schema.Struct({
  title: optStr,
  severity: optStr,
  area: optStr,
  description: optStr,
  repro: optStr,
  expected: optStr,
  actual: optStr,
  evidence: optStr,
});
export const FindingStatusBody = Schema.Struct({ status: optStr });
export const CreateProviderBody = Schema.Struct({
  name: optStr,
  baseUrl: optStr,
  model: optStr,
  apiKey: optStr,
});
export const UpdateProviderBody = Schema.Struct({
  name: optStr,
  baseUrl: optStr,
  model: optStr,
  command: optStr,
  apiKey: optStr,
});
export const ActiveProviderBody = Schema.Struct({
  providerId: optStr,
  model: optStr,
});
export const SettingsBody = Schema.Struct({
  name: optStr,
  email: optStr,
  workspace: optStr,
  role: optStr,
});
export const ChecklistBody = Schema.Record(Schema.String, Schema.Unknown);
export const CreateRuleBody = Schema.Struct({
  name: optStr,
  group: optStr,
  description: optStr,
});
export const ToggleRuleBody = Schema.Struct({
  enabled: Schema.optional(Schema.Unknown),
});
export const CreateKnowledgeBody = Schema.Struct({
  group: optStr,
  title: optStr,
  body: optStr,
});

/** Decode a request body; `requiredMessage` preserves the v1 error text. */
type AnySchema = Schema.Constraint & { readonly DecodingServices: never };

export const decodeBody = <S extends AnySchema>(
  schema: S,
  raw: unknown,
  requiredMessage?: string,
): Effect.Effect<S["Type"], ApiError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(schema)(raw),
    catch: () => new ApiError(400, requiredMessage ?? "invalid request body"),
  });

// --- Response schemas -------------------------------------------------------

const StepSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.String,
  status: Schema.Literals(["pending", "running", "done", "failed"]),
  at: Schema.NullOr(Schema.String),
});
const FindingSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  severity: Schema.Literals(["critical", "high", "medium", "low"]),
  area: Schema.String,
  description: Schema.String,
  repro: Schema.String,
  expected: Schema.String,
  actual: Schema.String,
  evidence: Schema.String,
  status: Schema.Literals(["open", "quarantined", "resolved"]),
});
const TestCaseSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  status: Schema.Literals(["untested", "pass", "fail", "blocked"]),
  note: Schema.String,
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
  platform: Schema.Literals(["Web", "iOS", "Android", "macOS"]),
  mode: Schema.String,
  status: Schema.Literals(["running", "completed", "failed"]),
  simulated: Schema.Boolean,
  providerName: Schema.String,
  model: Schema.String,
  seed: Schema.optional(Schema.Boolean),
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
  group: Schema.Literals(["Product", "Engineering"]),
  title: Schema.String,
  body: Schema.String,
});
export const SettingsSchema = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  workspace: Schema.String,
  role: Schema.String,
});

/** Validate an outgoing payload against its schema before sending it. */
export const checked = <S extends AnySchema>(
  schema: S,
  value: S["Type"],
): Effect.Effect<S["Type"], ApiError> =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(schema)(value),
    catch: () => new ApiError(500, "internal error"),
  });
