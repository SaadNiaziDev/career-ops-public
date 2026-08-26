# Setup Guide

UI-only local job search automation. Primary surface: `npm run web:dev` → http://localhost:3000.

## Prerequisites

- [Node.js](https://nodejs.org) 18+
- `git`
- Optional Claude, Codex, or Cursor CLI (auto-detected) or API key for scoring, drafting, and research
- Playwright Chromium for PDF generation and browser-heavy workflows

## Quick Start

```bash
git clone https://github.com/SaadNiaziDev/career-ops-public.git career-ops
cd career-ops
npm run install:web
npx --prefix web playwright install chromium
npm run dev
```

Open http://localhost:3000. On first run, the setup wizard walks you through connecting an AI provider (optional) and importing your CV (PDF, `.md`, or paste).

Or set it up by hand:

1. Open the web UI once so it can seed local templates, or copy `templates/portals.example.yml` → `portals.yml`
2. Copy `config/profile.example.yml` → `config/profile.yml`
3. Copy `modes/_profile.template.md` → `modes/_profile.md`
4. Create `cv.md` from your résumé (`examples/cv-example.md` is the heading guide)
5. Create `data/applications.md` from the template header if missing

## App workflows

Use the web UI for the full loop:

| Action | UI |
|--------|----|
| Add or evaluate a job | Add job |
| Portal scan | Explore |
| Pipeline health and status changes | Pipeline |
| Generate PDF | CV or a report action |
| Configure API keys, profile, and exports | Config |

## Personal data stays local

Never commit `cv.md`, `config/profile.yml`, `portals.yml`, `modes/_profile.md`, tracker files, reports, or outputs. See `DATA_CONTRACT.md`.
