# AI-Assisted Development Log

Exact handout columns: **Date | Task | Tool/Level | What it produced | What you changed and why | How you verified**. One row per meaningful use. No `.env`, passwords, session secrets, tokens or real student records were ever supplied.

| Date | Task | Tool / level | What it produced | What you changed and why | How you verified |
|---|---|---|---|---|---|
| 2026-09-10 | Schema rationale | Chat assistant / draft text | Explanation of `UNIQUE`, `FOREIGN KEY`, `ON DELETE CASCADE` and `counter_sequence` choices | Edited to match the actual schema; removed generic claims about bcrypt because the project uses scrypt | Compared every statement with `schema.sql` and `lib/migrate.js`; `npm run check` |
| 2026-09-11 | Matching write-up | Chat assistant / draft text | Plain-language explanation of the deterministic scoring rubric | Kept only the parts that match `scoreMatch()` weights; struck invented “machine learning” wording | Read `lib/matching.js`, ran a local scoring smoke test |
| 2026-09-13 | Privacy page copy | Chat assistant / draft text | First draft of `/privacy` notice | Added the real field table, DPO contact, retention rule and RA 10173 mapping from `AUDIT.md` | Rendered `/privacy`, compared each field with schema |
| 2026-09-14 | Accessibility copy | Chat assistant / draft text | Draft `/accessibility` statement | Replaced generic promises with the actual skip link, labels, ARIA and self-test limits | Keyboard-only walkthrough; `npm run check` |
| 2026-09-16 | Claim transaction review | Chat assistant / code review question | Checklist of inconsistency risks in claim approval | No code accepted; used it to confirm `returned` is the actual final report status and fixed the README | Read `models/claimModel.js`; manual approve/reject test |
| 2026-09-18 | AI log itself | Chat assistant / summary | Initial table of earlier AI use | Corrected dates, tools and verification columns to match evidence | Cross-checked with commit history |
| 2026-11-22 | Security hardening plan | Chat assistant / scoped agent audit | Inventory of routes, security controls and handout gaps | Rejected generic “add bcrypt” advice; kept scrypt. Rejected public Staff removal; added `STAFF_INVITE_CODE` instead so the required role dropdown remains | `npm run check`, HTTP CSRF tests, staff-registration rejection test |
| 2026-11-22 | CSRF + CSP implementation | Chat assistant / code draft | First design using a signed cookie and render wrapper | Changed multipart handling to defer verification until after multer; added nonce injection so CSP stays strict without `unsafe-inline` for scripts | `POST` without token → 403; with token → 401/422 as expected; CSP nonce appears in HTML and header |
| 2026-11-22 | Course evidence docs | Chat assistant / drafting | Outlines for requirements, test plan, defect log, UAT and turnover | Replaced placeholders with real file paths, routes, credentials policy and verified results; left UAT areas explicitly unfilled | `npm run check`; each referenced path exists |

## Disclosure rules used

- Every AI-assisted commit/PR should include `Assisted-by: <tool>` in its footer.
- AI output is reviewed like a teammate's PR: invented APIs, insecure defaults, scope creep and fake tests are rejected.
- A test is written from the requirement, not from the generated code, for each AI-assisted feature.
- If a secret is ever pasted: rotate first, purge history, notify the instructor and record the incident here.
