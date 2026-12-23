# Fharentic

Personal QA workspace for manual exploration and automation runs.
Web-first v1 — no desktop/Electron yet.

UI follows a calm, warm-paper design language: hairline borders, flat cards,
one lime accent. Runs in v1 are **simulated locally and labelled as such**;
manual QA (charter, test cases, findings, notes, Markdown export) is fully real.

## Run it

```sh
npm install
npm run dev        # web http://localhost:5173 · api http://localhost:8787
```

Production-style (single port, serves the built web app):

```sh
npm run build
npm start          # http://localhost:8787
```

Other scripts: `npm run typecheck`, `npm run dev:web`, `npm run dev:api`.

## What is inside

- **Sessions** — write a test charter, get planned steps + test cases, follow the
  timeline, mark test cases pass/fail/blocked, record findings with severity,
  reproduction steps, expected/actual, and evidence. Export a Markdown report
  ready to paste into Jira or a ticket.
- **LLM providers (Settings)** — Simulated (built-in default), Custom
  OpenAI-compatible (base URL + model + API key; planning calls
  `/chat/completions` for real when a key is set), and CLI entries for
  OpenCode / Codex / Claude with honest installed/not-installed detection
  (execution wiring is next). API keys live only in `data/db.json` on this
  machine (gitignored), are never returned to the browser in full, and never
  enter the repo or logs.
- **Rules & Knowledge** — business rules and product/engineering context.
  Record demo accounts by reference name only; never store real passwords.
- **Runs, Quarantine, command palette (Ctrl+K)**, responsive sidebar drawer.

## Structure

```
src/        React + Vite + TypeScript web app (plain CSS design tokens)
server/     Node TypeScript API (node:http), JSON file store, run engine
shared/     Types shared by web and server
data/       Local database (db.json, gitignored; seeded on first run)
scripts/    Dev runner (web + api together)
```

## Honest v1 limits

- No AI execution and no real browser/Playwright run yet: steps advance on a
  timer and findings are simulated, except step *planning* via a custom
  provider when configured. Each session has a Playwright script field ready
  for the future runner.
- Single user, no auth — run it locally, do not expose it to a network.
- Data is one JSON file; fine for personal use, not for concurrency.
