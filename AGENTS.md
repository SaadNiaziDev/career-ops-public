# Career-Ops - UI-Only Job Search Pipeline

Career-Ops is a local Next.js application. The supported product interface is `npm run dev` at `http://localhost:3000`. Do not add CLI commands, script entry points, child-process workers, or parallel implementations outside `web/`.

## Architecture

- UI and API routes: `web/src/app/`
- Components: `web/src/components/`
- Typed server services: `web/src/lib/core/`, `web/src/lib/cv/`, `web/src/lib/apply/`
- User data: repository-root Markdown, YAML, TSV, `data/`, `reports/`, and `output/`
- Templates: `templates/`
- Internal prompt rules: `modes/`

The web server reads and writes repository-root files directly. There is no separate database and no CLI compatibility layer.

## Data Contract

User-owned files must never be overwritten by system updates or fixtures:

- `cv.md`, `article-digest.md`, `voice-dna.md`, `portals.yml`
- `config/profile.yml`
- `modes/_profile.md`, `modes/_custom.md`
- `data/`, `reports/`, `output/`, `interview-prep/`, `writing-samples/`

System-owned code includes `web/`, `templates/`, non-profile files under `modes/`, and repository documentation/configuration.

Personal facts and targeting belong in `config/profile.yml` or `modes/_profile.md`. Procedural preferences belong in `modes/_custom.md`.

## Source Of Truth

User-facing content may use only the user-owned files above and statements made by the user in the current interaction. `writing-samples/` and `voice-dna.md` supply voice only. `modes/_custom.md` supplies procedure/style only.

Keywords may be reformulated but factual claims must never be fabricated. Never claim authorship of a project unless an allowed source attributes it to the user.

## Engineering Rules

- Put reusable server behavior in typed services, not API route files.
- Use structured parsers for Markdown/YAML/TSV data.
- Route user-layer writes through `web/src/lib/core/safe-write.ts` or an equivalent atomic service.
- Keep Playwright sequential for liveness and application workflows.
- Never submit an application, send a message, or contact anyone automatically.
- Validate job liveness with an ATS API or Playwright before presenting it as confirmed.
- Preserve canonical tracker states from `templates/states.yml`.
- Run `npm run typecheck` and `npm run build` before committing meaningful changes.

## Setup And Providers

The UI owns onboarding. A usable profile needs `cv.md`, `config/profile.yml`, `modes/_profile.md`, and `portals.yml`.

AI workflows use Claude, Codex, or Cursor. Local CLIs are auto-detected; API keys are an optional fallback stored write-only in `.env`. Provider calls remain behind `web/src/lib/core/ai-provider.ts`.
