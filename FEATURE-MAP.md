# Fharentic feature map (Momentic-clone scope, 23 Dec 2026)

Local, web-first, single-user, desktop tool. The same table is served at `GET /api/features`. Status is honest: **working** = built and
verified, **partial** = local equivalent with named limits, **not available** =
shown in UI/README with the reason, never faked.

| #   | Area                   | Local equivalent                                                                                                                                                                                                                                                                                    | Status  |
| --- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | QA agent (/mo)         | Brief with URL → cases split from brief → real Playwright run → second clean reproduction run before a functional finding is `confirmed` → findings expected/actual/repro → knowledge from "working as intended" → local schedules → CLI. Parallel = bounded parallel YAML runs, not a hosted fleet | partial |
| 2   | Test selection         | `POST /api/test-selection`: local git diff (or pasted diff) → YAML tests via `paths:` globs/labels, reasons, full-suite fallback, dry-run default                                                                                                                                                   | working |
| 3   | Failure classification | Heuristic classification at finding creation (console/network/assert = application; locator/template = test-authorship; auth/setup = test-setup; browser/timeout = infrastructure); manual override `PUT /api/findings/:id/classification`                                                          | working |
| 4   | AI triage              | `POST /api/triage` groups findings with a proposed regression YAML; `POST /api/triage/apply` writes only with `{approved: true}`, never overwrites. Grouping is heuristic, not an LLM. Quarantine skips without blocking                                                                            | partial |
| 5   | Web app testing        | Fharentic YAML (`tests/*.test.yaml`, `modules/*.module.yaml`), label/role/text/placeholder/testId locators (XPath rejected, CSS escape hatch), locator cache re-verified every run with heal in activity, parallel, route mocks, Chromium                                                           | working |
| 6   | Mobile testing         | Playwright device-viewport emulation for web. Native iOS/Android: **not available** (needs simulator/emulator/builds)                                                                                                                                                                               | partial |
| 7   | Regression testing     | Saved YAML suites, interval schedules while the server lives, run history + JUnit/JSON export, condition waits, step `retries`, soft assertions                                                                                                                                                     | working |
| 8   | PR testing             | `POST /api/pr-plan` read-only GitHub diff without token (private/rate-limited fails honestly) + happy/error/edge/adjacent/visual/performance cases; `POST /api/pr-run` real session on preview + Markdown summary. No GitHub App, no automatic posting                                              | partial |
| 9   | End-to-end testing     | YAML flows, request/graphqlRequest steps, route mocks (500/offline), visual-diff golden (pixel compare), authSave/authLoad. OTP manual; no provisioned inbox                                                                                                                                        | partial |
| 10  | Exploratory testing    | Programmed exploration from a brief (safe actions), reproduction run, honest blocked report (unreachable target / missing credentials), finding → regression YAML via triage                                                                                                                        | partial |
| 11  | Accessibility audits   | axe-core 4.14.1 (WCAG 2.0/2.1/2.2 A+AA tags) on visited states + keyboard Tab walk + accessible-name scan; confirmed/advisory/coverage-gap separated (`category`). Not a certification                                                                                                              | working |

Not available, with manual equivalents: native mobile, hosted browsers,
automatic GitHub App triggers, automatic PR posting, provisioned OTP inbox,
AI-vision assertions (`assertVisually` is screenshot + DOM/text check and
says so), LLM-planned `act` in YAML runs (programmed keyword exploration;
the session brief path can use a configured custom provider plan).

## Docs-derived additions (momentic.ai/docs + agentic-testing, read 23 Dec 2026)

- Agentic YAML: preset steps + `act:` goal actions + explicit assertions in one
  file; pre/postconditions the executing agent cannot skip; separate reviewer
  verification; step cache replay; permanent healing as a reviewed diff (never
  an automatic PR); product knowledge base; MCP authoring + CLI execution.
- File format: `fileType`/`id`/`url`/`steps`, setup/teardown, parameters,
  stable IDs, reusable parameterized modules, env variables + templating,
  labels, Fharentic JSON Schema for editor validation.
- Web step set as runner target: act, assert, assertVisually, extract,
  click/doubleClick/rightClick/dragAndDrop/hover/focus/blur,
  type/select/press/keyDown/keyUp/copy/paste, scroll ×4,
  navigate/newTab/switchTab/closeTab/goBack/goForward/refresh, dialog,
  wait/waitForUrl(+NotToMatch), checkPageContains/DoesNotContain,
  checkElement(+Attribute/Content/Name/Style), request/graphqlRequest,
  mock/removeRouteMock, recordRequests/getRecordedRequests/
  registerRequestListener/awaitListener, header, cookie, localStorage,
  authSave/authLoad, visualDiff golden, offline/online, javascript, if,
  module, fileUpload, soft assertions. Built where Playwright allows; the
  rest named here as not yet available.
- Auth: saved storage state reuse, manual OTP/TOTP, SSO via stored state,
  protection-bypass header.
- Project config: environments (base URL + variables + secrets), targets
  (test subset + viewport/UA/locale), browser, ai/provider, include/exclude
  globs, env precedence.
- CLI: init, run (parallel/shard), list, lint/check, doctor, quarantine,
  ai select/classify/triage, results (JSON/JUnit), snapshot, local MCP
  server, skills; session CLI start/send/read/status/sessions/wait/bugs/
  cases/report/stop/rename/archive/download/upload/secrets. Core commands
  working; the rest honest status here.
- Sessions: steer while running, effort (time/parallel agents), session
  settings (repo context, sign-in, test data, custom fields), report export,
  triage accept/fix/dismiss + Markdown export (posting only on approval),
  localhost targets direct (public tunnel only on explicit approval),
  test credentials from Aldi masked, MCP spec reading.
- Reliability: tiered auto-heal (in-run locator repair → transient recovery
  → permanent healing diff → quarantine), re-verified step/locator cache,
  repo runtime skills (.fharentic/skills).
- Results: run history dashboard, JUnit/JSON, export, local analytics API.
- Migration guides from Playwright/Cypress/Selenium/Appium/Maestro as docs,
  not automatic promises.

## Built step set (verified by the fixture smoke test)

act (programmed, pre/postcondition asserts), assert, assertVisually
(no-AI honesty note), extract, click/doubleClick/rightClick/hover/focus/
blur/dragAndDrop, type/select/press/keyDown/keyUp/copy/paste, scroll ×4
(+scrollIntoView), navigate/newTab/switchTab/closeTab/goBack/goForward/
refresh, dialog accept/dismiss, wait/waitForUrl/waitForUrlNotToMatch,
checkPageContains/DoesNotContain, checkElement/Attribute/Content/Name/
Style, request/graphqlRequest, mock/removeRouteMock,
recordRequests/getRecordedRequests, header, cookie, localStorage,
authSave/authLoad, visualDiff golden, offline/online, javascript (page,
5s timeout; Node in a vm sandbox without require/process), if,
parameterized module, fileUpload, soft assertions, accessibilityCheck,
screenshot.

Not built, parser rejects with a clear message: `registerRequestListener`,
`awaitListener` (use recordRequests + getRecordedRequests). Unknown actions
are rejected listing the supported set. CLI `session
stop/rename/archive/upload` answer honestly "not available yet".

Storage: SQLite schema v5 (finding classification/reproduction/category,
test_runs, schedules, test_quarantine). Auth states, locator cache and
visual baselines live in the local data dir (gitignored). Migration guides:
`docs/migration.md`.
