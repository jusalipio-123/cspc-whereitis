# Source inspection report (Week 15)

Target repository: counterpart group · Date / participants: ____________ · Method: read-only review of source against the ten-item checklist.

| # | Checklist item | Location | Severity | Description | Evidence |
|---|---|---|---|---|---|
| 1 | Every SQL statement parameterised | | | | |
| 2 | Every user value escaped (`<%= %>`) | | | | |
| 3 | Server-side validation on every input | | | | |
| 4 | Role/ownership check on every protected route | | | | |
| 5 | Errors handled; nothing technical shown | | | | |
| 6 | No secrets/keys/credentials in repo or history | | | | |
| 7 | Names say what things are; no dead code | | | | |
| 8 | Functions do one thing and fit one screen | | | | |
| 9 | AI-assisted sections identified and tested | | | | |
| 10 | Every requirement traceable to code and test | | | | |

Summary: Critical __ · Major __ · Minor __ · Trivial __. Recommendation: ____________.

Findings only — the counterpart group decides fixes. After receiving their report, open one issue per finding in our repo.

## Our own quick self-check

| Item | Where |
|---|---|
| SQL parameterised | All `pool.execute` calls use `?` placeholders; dynamic column names come from allow-lists (`routes/admin.js`) |
| Escaping | `<%= %>` for user data; `<%-` only for includes/static SVG/literal attribute fragments |
| Validation | `middleware/validate.js` plus route validators; 422 with preserved values |
| Roles/ownership | `middleware/roles.js` re-reads DB role; non-owner record access returns 404 |
| Errors | 4-arg handler in `app.js`, generic 500 view with ref ID |
| Secrets | `.env` gitignored; only `.env.example` committed; no BREVO key in local `.env` |
| Dead code | `views/admin/login.ejs` retained only as a compatibility fallback; `/admin/login` redirects to shared sign-in |
| AI sections | `docs/AI_ASSISTED_DEVELOPMENT.md`; tests listed in `docs/TEST_PLAN.md` |
| Traceability | `docs/REQUIREMENTS.md` → `docs/TEST_PLAN.md` → `docs/DEFECT_LOG.md` → `docs/CRITIQUE_TO_CHANGE.md` |
