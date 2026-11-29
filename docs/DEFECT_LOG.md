# Defect Log

Fields used: **ID, title, found by, build/commit, environment, steps, actual, expected, severity, priority, traces to requirement/test, evidence, assigned, status**.

| ID | Title | Found by | Build | Environment | Steps | Actual | Expected | Severity | Priority | Trace | Evidence | Assigned | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| DEF-01 | Public Staff self-registration grants moderation access | App audit | pre-hardening `dbf34ae` | Local + deployed | Register with role Staff, verified email, open `/admin/moderation` | `role='staff'` passed `requireStaff` | Staff accounts must require an issued code | Critical | P1 | FR-06 / TC-06 | Audit finding; fixed in `routes/myReports.js` | Team | Fixed — verify TC-06/07 |
| DEF-02 | Pending guest reports leaked through Possible matches | App audit | pre-hardening `dbf34ae` | Local + deployed | Create pending guest found report; open matching lost detail | Title/photo/reference appeared publicly | Hidden until staff approve | Major | P1 | FR-08 / TC-12 | Audit finding; fixed in `lib/matching.js` | Team | Fixed — verify TC-12 |
| DEF-03 | No per-form CSRF token | Handout Week 12 audit | pre-hardening `dbf34ae` | All | Inspect POST forms; submit without token | Only Origin + SameSite | Hidden `_csrf` on every POST | Major | P1 | FR-13 / TC-08, TC-09 | HTTP check: no token → 403; upload → 403 | Team | Fixed |
| DEF-04 | No browser security headers / CSP | Handout Week 12 audit | pre-hardening `dbf34ae` | All | `curl -I /sign-in` | No CSP, HSTS, X-Frame-Options | Helmet headers present | Major | P2 | FR-14 | Header check shows nonce CSP | Team | Fixed |
| DEF-05 | README said comments were owner-only | Doc audit | `dbf34ae` | Repo | Compare README route table with `routes/reports.js` | Contradiction | Signed-in viewers who can see the report | Minor | P3 | FR-04 | README updated | Team | Fixed |
| DEF-06 | README said claim approval sets `claimed` | Doc audit | `dbf34ae` | Repo | Compare `claimModel.js` with README row 8 | Actually sets `returned` | Documentation matches code | Minor | P3 | FR-10 | README updated | Team | Fixed |
| DEF-07 | `HOLDING_PERIOD_DAYS` documented but unused | App audit | `dbf34ae` | Repo | Grep env var usage | Hard-coded 90 in two partials | Env value drives the UI | Minor | P3 | FR-15 | `app.locals.holdingPeriodDays` added | Team | Fixed |
| DEF-08 | Deployed Hostinger site still serves old code | Live URL check | `dbf34ae` | `https://whereitis.xyz` | Fetch `/sign-in` | Old markup: admin link, Back to home | Updated markup | Critical | P1 | Deployment / turnover | Hosting owner must redeploy | Host owner | Open — blocked by access |

## DEF report template (copy for new issues)

```text
ID: DEF-00
Title:
Found by:
Build/commit:
Environment: OS, browser, Node, DB
Steps to reproduce:
  1.
Actual result:
Expected result:
Severity: Critical | Major | Minor | Trivial
Priority: P1 | P2 | P3
Traces to: FR-__ / TC-__ / checklist item __
Evidence: screenshot, response, log ref
Assigned:
Status: Open | In progress | Fixed | Verified | Closed
```

Severity: **Critical** = data loss/exposure or unusable; **Major** = main function fails; **Minor** = workaround exists; **Trivial** = cosmetic. Fix Critical/P1 before a presentation.
