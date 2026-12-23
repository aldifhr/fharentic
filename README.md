# Fharentic

Personal QA workspace for manual exploration and automation runs.
Web-first v1 — no desktop/Electron yet.

UI follows a calm, warm-paper design language: hairline borders, flat cards,
one lime accent. Runs in v1 are **simulated locally and labelled as such**;
manual QA (charter, test cases, findings, notes, Markdown export) is fully real.

## Stack

- **apps/web** — React 19 + Vite + TypeScript (plain CSS design tokens).
- **apps/server** — Effect (effect.website, Effect-TS 4.2.1): HttpRouter from
  `effect/http`, services as Context/Layer, Schema-validated request/response
  bodies, typed API errors. SQLite via `@effect/sql-sqlite-node` 4.2.1
  (Effect SQL over Node's built-in `node:sqlite`, no native build step).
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
npm start          # http://localhost:8787
```

Other scripts: `npm run typecheck`, `npm test` (Vitest, both apps),
`npm run check` (Biome lint + format), `npm run knip`,
`npm run dev:web`, `npm run dev:api`.

## Data

SQLite database at `apps/server/data/fharentic.db` (gitignored, created and
migrated idempotently on start; override with `DATABASE_PATH`). Tables:
sessions, steps, test_cases, findings, messages, providers, rules, knowledge,
settings, checklist, meta — quarantine is derived from finding status (also a
SQL view). On first run an existing legacy `data/db.json` is imported once;
otherwise example data is seeded. Provider API keys live only in this local
database, are never returned to the browser in full, and never enter the repo.

## What is inside

- **Sessions** — write a test charter, get planned steps + test cases, follow the
  timeline, mark test cases pass/fail/blocked, record findings with severity,
  reproduction steps, expected/actual, and evidence. Export a Markdown report
  ready to paste into Jira or a ticket.
- **LLM providers (Settings)** — Simulated (built-in default), Custom
  OpenAI-compatible (base URL + model + API key; planning calls
  `/chat/completions` for real when a key is set), and CLI entries for
  OpenCode / Codex / Claude with honest installed/not-installed detection
  (bare PATH name or absolute path; execution wiring is next). Each provider
  is an Effect service with its own Layer in `apps/server/src/providers.ts`.
- **Rules & Knowledge** — business rules and product/engineering context.
  Record demo accounts by reference name only; never store real passwords.
- **Runs, Quarantine, command palette (Ctrl+K)**, responsive sidebar drawer.

## Structure

```
apps/web/          React + Vite web app (index.html, src/, vite proxy /api -> :8787)
apps/server/       Effect HTTP API + SQLite store + simulated run engine
  src/index.ts     entry: layer composition, port 8787, serves apps/web/dist
  src/http.ts      HttpRouter routes (v1 API contract, unchanged)
  src/store.ts     SQLite schema/migration/legacy import (Store service)
  src/providers.ts LLM provider services + layers, command detection
  src/schemas.ts   Effect Schema request/response validation
  test/            Vitest: store CRUD, API contract, provider layer
packages/shared/   @fharentic/shared — types shared by web and server
scripts/           Dev runner (web + api together)
```

## Honest v1 limits

- No AI execution and no real browser/Playwright run yet: steps advance on a
  timer and findings are simulated, except step _planning_ via a custom
  provider when configured. Each session has a Playwright script field ready
  for the future runner.
- Single user, no auth — run it locally, do not expose it to a network.
- The working set is loaded into memory and persisted transactionally on each
  change; fine for personal local use, not for concurrent writers.
