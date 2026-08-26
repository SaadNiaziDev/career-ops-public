# career-ops

Local-first, UI-only job search command center. Scan public ATS directories, evaluate roles, manage the application pipeline, tailor CVs, generate PDFs and drafts, and prepare application forms from one local web app.

This is a UI-first fork of [santifer/career-ops](https://github.com/santifer/career-ops), maintained by [Saad Ali Khan](https://github.com/SaadNiaziDev).

## Start

```bash
git clone https://github.com/SaadNiaziDev/career-ops-public.git career-ops
cd career-ops
npm run install:web
npx --prefix web playwright install chromium
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Architecture

- `web/` contains the complete Next.js application and all TypeScript services.
- `cv.md`, `config/profile.yml`, `portals.yml`, `data/`, `reports/`, and `output/` are the local data layer.
- There is no CLI workflow and no script runner. The UI calls typed server services directly.
- Anthropic and OpenRouter keys are configured in **Config -> AI keys** and stored write-only in `.env`.
- Playwright is used by the web process for liveness checks, application assistance, and PDF rendering.

## Main Workflows

- **Today**: current priorities and follow-ups.
- **Explore**: free Greenhouse, Lever, Ashby, and Workday scans plus provider-backed AI search.
- **Pipeline**: evaluate roles, track stages, and create application assets.
- **Apply**: inspect and prefill live application forms without submitting.
- **CV**: edit the canonical CV, preview templates, and export PDF.
- **Portals**: tune title, location, and company targeting.
- **Config**: manage provider keys, profile data, ranking weights, and local exports.

## Local Data

The user layer is never replaced automatically:

- `cv.md`
- `article-digest.md`
- `config/profile.yml`
- `modes/_profile.md`
- `modes/_custom.md`
- `portals.yml`
- `data/`, `reports/`, `output/`, `interview-prep/`, and `writing-samples/`

Generated content is grounded only in those files and facts supplied in the current interaction. Keywords may be reformulated but factual claims are never invented.

## Commands

```bash
npm run dev
npm run build
npm run typecheck
npm run start
```

## License

MIT. See [LICENSE](LICENSE).
