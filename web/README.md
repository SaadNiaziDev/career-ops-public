# career-ops web

Local-first web app for career-ops. It reads and writes the same files as the core engine (`cv.md`, `config/`, `data/`, `reports/`, `output/`) — no cloud database, no duplicate tracker.

## Quick start

Requires Node 20+.

```bash
# From repo root (first time)
npm run install:web

# Launch the UI
npm run dev
```

Open http://localhost:3000.

Point at another checkout with `CAREER_OPS_ROOT=/path/to/career-ops` in `web/.env.local`.

## AI providers

Evaluation, research, and drafting use Claude, Codex, or Cursor from **Config**. Local CLIs are detected automatically; an API key is only needed if that CLI is not installed. Deterministic workflows such as tracking, scanning, PDF rendering, and liveness checks run locally.

## Features

- **Today** — follow-ups, fresh matches, roles awaiting a decision
- **Add job** — paste a URL; evaluate, add to inbox, or AI-search similar roles
- **Explore** — free reverse-ATS scan; optional AI hunt (requires a configured AI provider)
- **Pipeline** — inbox triage, tracker, reports, status updates
- **Outreach** — contacts ledger + cover/email/contact drafts per role
- **Apply kit** — tailored CV (PDF), cover letter, recruiter email, find contacts (one-click on each report)
- **Apply** — assisted form prefill; never auto-submits
- **Analytics / CV / Portals / Config**

## Safety

- Runs entirely on your machine
- Never submits applications for you
- Your CV and tracker stay in local files under the repo root

## Development

```bash
npm run typecheck
npm run build
```
