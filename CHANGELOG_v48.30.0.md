# v48.30.0 — iFlow Health Check

New page that scores a loaded iFlow and lists what to fix, with 11 fixed rules:
hardcoded secrets, no exception handling, plain http receivers, hardcoded URLs,
receivers without authentication, routers without a default route, missing
scripts, payload logging, no timeout, unused files and default step names.

- Runs in the browser from the ZIP. No AI, no tenant.
- Findings never contain the secret itself, only where it is.
- Results download as Markdown.
- Rules live in `src/lib/healthCheck.js`; add one by adding an entry to `RULES`.
