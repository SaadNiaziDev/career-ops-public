# Codex Worker Guide

Career-ops is a web app. Codex is supported as a background worker engine that the UI can invoke for scoring, drafting, research, and planning.

## How Codex maps to the app

- `AGENTS.md` is the shared instruction source.
- Root `CODEX.md` is the thin Codex wrapper that imports `AGENTS.md`.
- The web UI is the user-facing workflow. Do not tell users to run career-ops modes from Codex manually.

## Setup

In the web UI, open **Config → Engines & keys**, select Codex when it is detected, and make sure it is authenticated on the machine.

## Worker behavior

When the UI launches a Codex worker, it passes the relevant mode instructions and the job-specific input. The worker should:

- read only the files named by the prompt or mode,
- write only the requested local artifacts,
- never submit applications, send messages, or click final submit buttons,
- preserve the user-layer/system-layer boundary in `DATA_CONTRACT.md`.

## Notes

- Browser-heavy flows still depend on Playwright being available to the app or worker.
- If Codex is unavailable, the UI can use another configured engine or deterministic local services where possible.
