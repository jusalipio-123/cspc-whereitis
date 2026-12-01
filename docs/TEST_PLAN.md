# Test Plan — Manual cases, automated checks and defect flow

Build under test: `main` after the security-hardening commit · Environment: XAMPP MySQL on `127.0.0.1:3306`, Node on `http://localhost:3000` · Browser: current Chrome/Edge.

## 1. Dependency-free gate

```bash
npm run check
```

Checks every JS file with `node --check` and compiles all 57 EJS templates. Run before every commit. It needs no database, so it also works on a clean clone.

## 2. Manual test cases (≥15, with boundary / negative / security / accessibility)

| ID | Title | Precondition | Steps | Expected | Req. |
|---|---|---|---|---|---|
| TC-01 | Create lost report | Signed in as student | New report → Lost → valid fields → Submit | 303, `LF-YYYY-NNNN` shown, row in DB | FR-07 |
| TC-02 | Empty title (boundary) | New report form | Clear title → Submit | 422, value preserved, error next to field | FR-07 |
| TC-03 | 255/256-char title (boundary) | New report form | Enter 255 then 256 chars | 255 passes; 256 rejected with max-length error | NFR-06 |
| TC-04 | Cross-account edit (security) | Signed in as student A | Open student B's `/edit` URL | 404, no data revealed | FR-04 |
| TC-05 | Student at admin URL (security) | Signed in as student | Open `/admin` and `/admin/moderation` | 404 / redirect, no admin content | FR-05 |
| TC-06 | Student role from email (security) | Verified `@my.cspc.edu.ph` email | Register and submit a forged `role=staff` value | Student account created; role input absent and Staff role ignored | FR-01, FR-06 |
| TC-07 | Teacher role from email | Verified `@cspc.edu.ph` email | Register with any submitted role value | Teacher account created from the verified domain | FR-01 |
| TC-08 | Missing CSRF token (security) | Any form page | POST after removing `_csrf` | 403 with friendly message, no state change | FR-13 |
| TC-09 | Multipart missing CSRF (security) | `/reports/new` | Submit guest form without `_csrf` | 403 before any upload is saved | FR-13 |
| TC-10 | Stored XSS attempt (security) | Signed in | Put `<script>alert(1)</script>` in title | Rendered literally; View Source shows escaped entities | NFR-06 |
| TC-11 | SQL-like input (security) | Search box | Enter `' OR 1=1 --` | Treated as a literal search term; parameterised query | NFR-06 |
| TC-12 | Guest report hidden from matches (security/privacy) | Pending guest found report | Open a matching lost report detail | Pending guest report absent from “Possible matches” | FR-08 |
| TC-13 | Approve guest report | Signed in as staff | `/admin/moderation` → Approve | Report becomes publicly visible and matchable | FR-08 |
| TC-14 | Claim approval transaction | Two pending claims | Approve one | Approved → `returned`, sibling → `rejected`, one transaction | FR-10 |
| TC-15 | Session expiry | Signed in, cookie removed or >30 min | Refresh `/my-reports` | Redirect to `/sign-in?next=...` | FR-04 |
| TC-16 | Wrong password | Sign-in page | Wrong password | 401 generic message; no hint which field was wrong | FR-02 |
| TC-17 | Password boundary | Register | 9 then 10 chars | 9 rejected, 10 accepted if other rules pass | NFR-01 |
| TC-18 | Keyboard-only main task | Any page | Tab to search, type, Enter; skip link; focus a form | All reachable, focus visible, no trap | NFR-07 |
| TC-19 | Owner finds own lost item | Signed in as owner of an open or matched lost report | Open the report and choose Mark as returned | Report becomes returned; only its owner can perform the action | FR-07 |
| TC-20 | 200% zoom | Home + report list | Browser zoom to 200% | No horizontal scroll; controls usable | NFR-08 |
| TC-21 | Greyscale status | Report list | Apply greyscale filter | Status still readable as text, not colour alone | NFR-07 |

## 3. Automated tests (committed)

`app.js` exports the Express app and `server.js` owns `listen()`, so SuperTest attaches without binding a port.

```bash
npm test     # pretest resets campus_system_test, then vitest run
```

- `tests/unit/core.test.js` — 14 assertions over `lib/matching.js`, `lib/passwords.js` and `middleware/validate.js`, including 255/256 boundaries, trimming, allow-lists, apostrophe/emoji tokenisation and password hash round-trips.
- `tests/routes/app.test.js` — 10 SuperTest cases: health, CSRF input/CSP header, missing-CSRF 403, reflected-XSS escaping, Staff-without-code 422, valid sign-in, `/my-reports`, `next=/admin` block, student-at-admin denial, and CSRF-protected sign-out.
- `scripts/setup-test-db.js` resets **only** `campus_system_test` from `schema.sql` and seeds deterministic demo accounts. It sets `DB_NAME` itself; the live `whereitis` DB is never touched.
- Latest run at this build: **2 files, 24 tests passed** in 4.54 s.

Do not report a passing suite from an older commit — paste the actual terminal output with the build hash.

## 4. Mutation checks (three functions)

1. Change `scoreMatch` to return `score + 100`; a test asserting the 40-point floor must fail.
2. Change `passwords.validate` to skip the length rule; a 9-character boundary test must fail.
3. Change the `moderation_status` filter to allow `pending`; TC-12 must fail.

If nothing fails, the behaviour is untested. Restore the original code immediately after each check.

## 5. Defect flow

Open one GitHub issue per failed case using the DEF template in `docs/DEFECT_LOG.md`, label it `bug | enhancement | documentation | accessibility`, link the requirement and test ID, triage severity **and** priority, fix Critical/P1 first, then re-run the exact case and record the commit/PR in the log.
