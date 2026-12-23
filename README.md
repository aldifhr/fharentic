# Fharentic

Personal QA workspace for manual exploration and automation runs.
Web-first v1 — no desktop/Electron yet.

UI follows a calm, warm-paper design language: hairline borders, flat cards,
one lime accent. A brief containing an **http(s) URL runs for real** in
Playwright Chromium — preview video, Activity steps with problem markers,
Console and Network capture. A brief **without a URL is a labelled
simulation** (no browser, no invented evidence). Manual QA (charter, test
cases, findings, notes, Markdown export) is fully real.

## Stack

- **apps/web** — React 19 + Vite + TypeScript (plain CSS design tokens).
- **apps/server** — Effect (effect.website, Effect-TS 4.2.1): HttpRouter from
  `effect/http`, services as Context/Layer, Schema-validated request/response
  bodies, typed API errors. SQLite via `@effect/sql-sqlite-node` 4.2.1
  (Effect SQL over Node's built-in `node:sqlite`, no native build step).
  Real runs use `playwright-core` 1.66.1 (exact pin) driving a locally
  installed Chromium: `$CHROMIUM_PATH`, else the Playwright browser cache
  (`~/.cache/ms-playwright/chromium*`), else the `chrome` channel. No
  browser is downloaded by the app; install one with
  `npx playwright-core install chromium` (or set `CHROMIUM_PATH`) if the
  cache is empty — without Chromium a URL run fails honestly with the
  launch error in its summary.
- **packages/shared** — `@fharentic/shared/types`, the API types both apps use.
- npm workspaces monorepo; Vitest tests, Biome lint/format, Knip dead-code check.

## Run it

```sh
npm install        # once, at the repo root (installs all workspaces)
npm run dev        # web http://localhost:5173 · api http://localhost:8787
```

Production-style (single port, serves the built web app):

```sh
npm run build
npm start          # http://127.0.0.1:8787 (loopback only)
```

The server binds `127.0.0.1` only — there is no auth, so it is never exposed
to a network. API mutations require `content-type: application/json` and a
loopback `Host`/`Origin` (CSRF / DNS-rebinding guard); request bodies are
capped at 1 MB. `PORT` must be an integer 1-65535.

Other scripts: `npm run typecheck`, `npm test` (Vitest, both apps),
`npm run check` (Biome lint + format), `npm run knip`,
`npm run dev:web`, `npm run dev:api`.

## Data

SQLite database at `apps/server/data/fharentic.db` (gitignored, created and
migrated on start — `schema_version` 5, checked, and a newer database is
refused; override with `DATABASE_PATH`). Tables: sessions, steps, test_cases,
findings (with classification/reproduction/category), messages, console_logs,
network_logs, providers, rules, knowledge, settings, checklist, test_runs,
schedules, test_quarantine, meta —
quarantine is derived from finding status (also a SQL view). Writes are
transactional per-entity diffs: a mutation edits a clone, persists only the
changed rows, and swaps the working set in only after the persist succeeds.
On first run an existing legacy `db.json` next to the database (or the old
root `data/db.json` for the default location only — an env override never
imports it) is validated against the full schema and imported once; an
invalid legacy file is logged with its path and example data is seeded
instead of crashing. Provider API keys live only in this local database, are
never returned to the browser in full, and never enter the repo.

## What is inside

- **Sessions** — write a test charter, get planned steps + test cases, follow the
  timeline, mark test cases pass/fail/blocked, record findings with severity,
  reproduction steps, expected/actual, and evidence. Export a Markdown report
  ready to paste into Jira or a ticket.
- **Real runs (URL in the brief)** — Playwright Chromium at 1280x720 opens
  only the URL named in the brief, records a preview video to
  `apps/server/data/videos/<sessionId>.webm` (gitignored, served with Range
  support at `GET /api/sessions/:id/video` for seeking; a follow-up message
  re-runs and overwrites it), and captures console entries (incl. page
  errors) and network method/url/status/duration (max 500 each, no headers,
  bodies or cookies). Steps are labelled like an agent timeline
  (`Open <host>`, `Type into Email`, `Click Sign In`, `Check that …`,
  `Scroll through the page`, `Take a screenshot`) with `offsetMs` for video
  seeking and `problem: true` when a step fails or produces console/network
  error evidence. Without an LLM plan this is honest programmed exploration:
  inventory interactive elements, fill only safe fields (example email/search
  values; a password only when the brief gives explicit credentials, masked
  in every log), click only non-destructive same-origin buttons/links
  (delete/pay/checkout/order/logout/submit are never pressed), then check,
  scroll and screenshot (max ~12 steps, 5s per action). Findings and
  test-case pass/fail/blocked come from captured evidence only. Safety:
  `file://`, URLs with embedded credentials and cloud-metadata endpoints
  (169.254.169.254, metadata.google.internal) are rejected;
  localhost/private targets are allowed only because the brief explicitly
  named them — do not point a brief at anything you do not own or have
  permission to test.
- **LLM providers (Settings)** — Simulated (built-in default), Custom
  OpenAI-compatible (base URL + model + API key; planning calls
  `/chat/completions` for real when a key is set, and planned steps then
  execute in the real browser when the brief has a URL — a plan containing
  destructive clicks, cross-origin navigation or password typing without
  explicit credentials falls back to labelled programmed exploration). Custom base URLs are
  SSRF-guarded: only public
  http(s) endpoints are allowed (loopback/private/link-local/metadata
  addresses and hostnames resolving to them are rejected at save, test and
  plan time, redirects included). A deliberately local provider such as
  Ollama needs `FHARENTIC_ALLOW_PRIVATE_PROVIDER_URLS=1` in the server
  environment. CLI entries for OpenCode / Codex / Claude have honest
  installed/not-installed detection (bare PATH name or absolute path;
  execution wiring is next). Each provider
  is an Effect service with its own Layer in `apps/server/src/providers.ts`.
- **Rules & Knowledge** — business rules and product/engineering context.
  Record demo accounts by reference name only; never store real passwords.
- **Runs, Quarantine, command palette (Ctrl+K)**, responsive sidebar drawer.

## YAML tests, selection, triage, PR, accessibility (clone features)

Status per area is honest in `FEATURE-MAP.md` and at `GET /api/features`
(working / partial / not available, with reasons — native mobile, hosted
browsers, GitHub App automation, provisioned OTP inbox and AI-vision
assertions are not available and never faked).

- **YAML tests** — `tests/*.test.yaml` + reusable `modules/*.module.yaml`
  (`fileType: fharentic/test/v1 | fharentic/module/v1`, labels, `paths` for
  test selection, parameters, `before`/`steps`/`after`,
  `{{ env.X }}` / `{{ params.x }}` / `{{ vars.x }}` templating; JSON Schema
  in `schemas/fharentic-test.schema.json`). Steps cover act/assert/
  assertVisually (screenshot + DOM check, no AI vision — it says so),
  extract, the full click/type/key/scroll/tab/dialog/wait/check set,
  request/graphqlRequest, route mocks, recorded requests, header/cookie/
  localStorage, authSave/authLoad (storage state in the gitignored data
  dir), visualDiff golden baseline, offline/online, page/Node-sandboxed
  javascript, if, parameterized modules, fileUpload and soft assertions.
  `registerRequestListener`/`awaitListener` are not built; the parser
  rejects them (and any unknown action) with a clear message. Locators are
  label/role/text/placeholder/testId based (XPath rejected); resolved
  locators are cached in the data dir, re-verified every run, and healed
  with an activity note when the cached strategy stops matching.
- **Config** — `fharentic.config.yaml` (see `fharentic.config.example.yaml`):
  environments (base URL, variables, secret env names), targets (labels,
  viewport/UA/locale — mobile-web emulation of the tested site), browser,
  ai/provider, include/exclude globs. Env precedence: config < test file <
  process environment < run overrides; secrets come from the process
  environment by name only.
- **API** — `GET /api/features`, `GET /api/tests`,
  `POST /api/tests/run {ids?, target?, environment?, parallelism?}` (bounded
  parallel, persisted history), `GET /api/test-runs`,
  `GET /api/test-runs/:id/junit|json`, `PUT /api/tests/:id/quarantine`,
  `POST /api/test-selection {repoPath?|diffText?, dryRun?}`,
  `PUT /api/findings/:id/classification`,
  `POST /api/findings/:id/working-as-intended` (→ knowledge entry),
  `POST /api/triage {sessionId?}` + `POST /api/triage/apply` (only with
  `{approved: true}`, never overwrites), `GET/POST/DELETE /api/schedules`
  (interval schedules run while the server lives),
  `POST /api/pr-plan {prUrl, previewUrl}` (read-only GitHub diff, no token;
  private/rate-limited PRs fail honestly) and `POST /api/pr-run` (real
  session on the preview + Markdown summary, nothing posted),
  `GET /api/analytics`.
- **Brief runs** — a URL brief splits into test cases, runs for real, and
  functional findings are verified by a second clean run before they count
  as `confirmed` (`reproduction: confirmed|unconfirmed|not-reproduced`).
  Unreachable targets and missing credentials are reported as blocked.
  Accessibility briefs (or `mode: "Accessibility"`) add an axe-core audit
  (WCAG 2.2 AA tags) with keyboard walk and accessible-name checks;
  confirmed/advisory/coverage-gap findings stay separate.
- **CLI** — `node apps/server/bin/fharentic.mjs <command>` (bin `fharentic`):
  init, list, lint/check, run, doctor, quarantine, ai select/classify/
  triage, results --format json|junit, snapshot, mcp (stdio tools
  list_tests/run_test/list_sessions), session
  start/send/read/status/sessions/wait/bugs/cases/report/download/secrets
  via the local API. `session stop/rename/archive/upload` are not available
  yet and say so. Migration guides: `docs/migration.md`.

## Structure

```
apps/web/          React + Vite web app (index.html, src/, vite proxy /api -> :8787)
apps/server/       Effect HTTP API + SQLite store + run engine (real + simulated)
  src/index.ts     entry: layer composition, port 8787, serves apps/web/dist
  src/http.ts      HttpRouter routes (API contract + video Range endpoint)
  src/real-run.ts  Playwright Chromium run: video/console/network, safe actions
  src/yaml-test.ts YAML format parser/validation, discovery, config, templating
  src/yaml-runner.ts YAML step runner: locators+cache heal, mocks, visual diff
  src/accessibility.ts axe-core audit + keyboard walk + accessible names
  src/analysis.ts  classification, selection, triage, PR plan, analytics, JUnit
  src/test-service.ts suite runs + history, quarantine, local scheduler
  src/cli.ts       fharentic CLI + MCP stdio server
  src/run-engine.ts real vs simulated dispatch, fiber cleanup/failure handling
  src/store.ts     SQLite schema v4/migration/legacy import (Store service)
  src/providers.ts LLM provider services + layers, command detection
  src/schemas.ts   Effect Schema request/response validation
  test/            Vitest: store CRUD, API contract, provider layer
packages/shared/   @fharentic/shared — types shared by web and server
scripts/           Dev runner (web + api together)
```

## Honest v1 limits

- Real execution needs a URL in the brief and a local Chromium (see Stack).
  Without a URL the run is a labelled simulation: steps advance on a timer
  and findings are simulated. Programmed exploration is deliberately
  conservative (no destructive clicks, no payments, no form submissions
  beyond safe buttons), so deep flows still need a custom LLM provider plan
  or manual QA. Video duration is the measured run duration, and only the
  latest run's video/steps/logs are kept per session.
- Single user, no auth — the server binds loopback only; do not put a
  reverse proxy in front of it without adding auth first.
- The working set is loaded into memory and persisted as per-entity diffs on
  each change; fine for personal local use, not for concurrent writers.
- Provider URL checks resolve DNS before fetching, but fetch resolves again,
  so a narrow DNS-rebinding (TOCTOU) window remains; the guard still blocks
  stored private URLs and ordinary rebinding to private addresses.
