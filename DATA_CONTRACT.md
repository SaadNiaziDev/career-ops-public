# Data Contract

Career-Ops has two ownership layers.

## User Layer

Never replace automatically:

- `cv.md`, `article-digest.md`, `voice-dna.md`, `portals.yml`
- `config/profile.yml`
- `modes/_profile.md`, `modes/_custom.md`
- `data/`, `reports/`, `output/`, `interview-prep/`, `writing-samples/`

All writes use atomic TypeScript services in `web/src/lib/`.

## System Layer

May change with application releases:

- `web/`
- `templates/`
- non-profile files in `modes/`
- examples, documentation, and repository configuration

There is no CLI or script compatibility layer. The web application and its typed services are the sole implementation.

## Content Boundary

Generated content is grounded only in the user-layer source files listed in `AGENTS.md` and facts supplied in the current interaction. Style files do not introduce facts. Unsupported claims are omitted or confirmed with the user.
