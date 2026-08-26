# Templates

System-layer assets consumed by the web application. Put personal data and targeting in the user-layer files described by `DATA_CONTRACT.md`.

| File | Purpose |
|------|---------|
| `cv-template.html` | ATS-oriented CV PDF layout |
| `resume-template.html` | Short resume variant |
| `cover-letter-template.html` | Cover letter preview layout |
| `portals.example.yml` | Portal configuration seeded during onboarding |
| `states.yml` | Canonical application states and aliases |
| `contacts.example.tsv` | Contact ledger starter |
| `blacklist.example.md` | Company exclusion starter |
| `benchmarks.yml` | Analytics benchmark data |

Customize active portal settings in root `portals.yml`. CV layout changes belong in the HTML templates and are rendered by the web PDF service.
