# Critique-to-change table (Round 1 → Round 2)

Evidence rule: every critique needs an issue, a code/docs change and a verification link. Issue numbers can be filled in when the GitHub issues are created.

| Critique ID | Issue | What changed | Evidence |
|---|---|---|---|
| C-01 | Staff self-registration privilege escalation | Added `STAFF_INVITE_CODE` server check; empty value disables Staff signup; UI shows code only for Staff | `routes/myReports.js`, `views/myReports/register.ejs`, `public/js/app.js`; TC-06/07; HTTP test returned 422 |
| C-02 | Pending guest reports visible in Possible matches | `suggestMatches()` now filters `moderation_status IS NULL OR 'approved'` | `lib/matching.js`; TC-12 |
| C-03 | No CSRF token on POST forms | Signed 12-hour token injected into every POST form; multipart checked after multer; Origin check kept as defence in depth | `middleware/csrf.js`, `middleware/upload.js`, `app.js`; no token → 403, with token → normal validation |
| C-04 | No security headers / CSP | Helmet with nonce-based script CSP, HSTS in production, frame/clickjacking protection | `app.js`; header check shows `script-src 'self' 'nonce-…'` and no `unsafe-inline` for scripts |
| C-05 | Auth pages looked inconsistent with mobile layout | Forgot-password moved below field; Google block added; links normal weight/no underline; lower rows centred; Back to home removed | `views/myReports/*.ejs`, `views/admin/login.ejs`, `public/css/style.css`; `npm run check` + HTTP render check |
| C-06 | README contradicted code | Comments auth, claim status, `/admin/login` redirect, Staff code and env docs corrected | `README.md`; grep verified no stale “Owner only” comment row |
| C-07 | `HOLDING_PERIOD_DAYS` documented but unused | Exposed as `app.locals.holdingPeriodDays` and used in both card partials | `app.js`, `views/partials/boardCard.ejs`, `views/partials/foundCard.ejs` |
| C-08 | Live deployment out of date | Deployment/turnover note records the exact Hostinger redeploy step and owner | `docs/DEPLOYMENT_AND_TURNOVER.md`; live URL still old until owner redeploys |
| C-09 | Presentation looked like every other lost-and-found site | Added a trust strip explaining verified accounts, moderation and private claims; kept deterministic matching and security as differentiators | `views/home.ejs`, `public/css/style.css` |
| C-10 | No automated test evidence | Added Vitest + SuperTest suite (24 tests) with an isolated `campus_system_test` reset script | `tests/unit/core.test.js`, `tests/routes/app.test.js`, `scripts/setup-test-db.js`; `npm test` output in `docs/TEST_PLAN.md` |

## Still open / honest limits

- Hostinger redeploy is blocked on hosting-account access (DEF-08).
- UAT with two real intended users is a template until actually observed (`docs/UAT_REPORT.md`).
- External WCAG audit, shared Redis rate limiting and change-password page are declared remaining work, not hidden. The Vitest suite is present but does not replace the required manual UAT.
