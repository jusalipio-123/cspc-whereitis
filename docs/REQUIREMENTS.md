# CSPC WhereITis — Requirements Document

Version 1.2 · 2026-11-22 · Traceability: `docs/CRITIQUE_TO_CHANGE.md`

## 1. Introduction

CSPC WhereITis is a web-based lost-and-found system for Camarines Sur Polytechnic Colleges. It lets students, staff and teachers report lost or found items, discover deterministic possible matches, file claims, message other parties through the site, and lets staff moderate guest submissions and manage reports. The system is the CCIT 106 final project and is demonstrated at `https://whereitis.xyz` (deployment controlled by the hosting-account owner) with a local fallback at `http://localhost:3000`.

## 2. Stakeholders and users

| Stakeholder | User? | Interest / influence / need |
|---|---|---|
| CSPC students | Yes | File and recover personal items; need fast, private reporting. High influence as primary users. |
| Staff / teacher accounts | Yes | Review guest reports, handle claims queue, update report status. High influence on data quality. |
| Administrator | Yes | Manage categories/locations, bulk updates, exports, role integrity. Highest influence. |
| Guidance / Student Affairs office | No | Needs an auditable, respectful process for returned items. Medium influence. |
| Campus IT office | No | Needs deployment, backups, incident response and no leaked secrets. High influence at deployment. |
| Data Protection Officer (DPO) | No | Needs RA 10173 alignment, retention, minimal personal data. High influence on policy. |
| Instructor / panel | No | Needs evidence of all CCIT 106 outcomes. High influence on grading. |

## 3. Current process

Before the system, reports were posted in social-media groups or on notice boards. Pain points: no structured search, no ownership proof workflow, no status tracking, duplicate posts, and personal contact details exposed publicly. The system replaces that with one searchable board, account-scoped records, a claim workflow and staff moderation.

## 4. Functional requirements (MoSCoW)

| ID | Priority | Requirement | Evidence |
|---|---|---|---|
| FR-01 | Must | A visitor can register with full name, ID number, verified CSPC email, password and confirmation. The email domain assigns Student (`@my.cspc.edu.ph`) or Teacher (`@cspc.edu.ph`); no role is selectable. | `routes/myReports.js`, `views/myReports/register.ejs` |
| FR-02 | Must | Registration uses scrypt password hashing, email verification and one generic sign-in error. | `lib/passwords.js`, `lib/mailer.js` |
| FR-03 | Must | All roles sign in through `/sign-in`; admins land on `/admin`, others on `/my-reports`. | `routes/myReports.js` (`dashboardFor`) |
| FR-04 | Must | A signed-in user sees only their own reports, claims, notifications and threads. | Scoped queries in `models/*`, 404 for non-owners |
| FR-05 | Must | Staff/admin role checks re-read `users.role` from the database on every protected request. | `middleware/roles.js` |
| FR-06 | Must | Staff and Administrator roles cannot be self-assigned during registration; Staff access is assigned by an administrator. | `models/userModel.js`, `routes/myReports.js` |
| FR-07 | Must | Registered users can create, edit (while open), withdraw and mark an active lost report returned when they find it; owners confirm handover for claimed items. | `routes/reports.js` |
| FR-08 | Must | Guests can submit a found-item report; it stays hidden from public lists and matches until staff approve. | `lib/antispam.js`, `lib/matching.js`, `routes/moderation.js` |
| FR-09 | Should | Deterministic matching suggests up to five opposite-kind reports scoring ≥40, with reasons. | `lib/matching.js` |
| FR-10 | Should | Users can file a claim with proof; approving one claim rejects siblings in one transaction. | `routes/claims.js`, `models/claimModel.js` |
| FR-11 | Should | In-app notifications and report-scoped messaging are available to signed-in users. | `routes/notifications.js`, `routes/messages.js` |
| FR-12 | Should | Admin can manage categories/locations, bulk-update status and export a monthly CSV. | `routes/admin.js` |
| FR-13 | Should | Every state-changing form carries a CSRF token; state-changing requests also check Origin. | `middleware/csrf.js`, `app.js` |
| FR-14 | Must | Browser security headers include a nonce-based CSP, HSTS in production and clickjacking protection. | `app.js` (helmet) |
| FR-15 | Could | A configurable holding period (default 90 days) is shown on found-item cards. | `app.locals.holdingPeriodDays`, card partials |
| FR-16 | Won't | Real Google OAuth, SMS notifications, AI-based image recognition, public admin registration, payments. | Out of scope below |

## 5. Non-functional requirements (measurable)

| ID | Requirement |
|---|---|
| NFR-01 | Password verification uses scrypt with N=32768, r=8, p=3; no MD5/SHA-1/plain text. |
| NFR-02 | CSRF tokens are 24 random bytes plus HMAC-SHA256, expire after 12 hours, and are compared in constant time. |
| NFR-03 | Cookies are HttpOnly, `SameSite=Lax`, Secure in production; identity cookie expires after 30 minutes. |
| NFR-04 | Sign-in allows 5 failures/account and 20/IP per 15 minutes before a pause. |
| NFR-05 | Uploaded photos are max 5 MB, magic-byte checked, renamed to 32 hex chars, written only after validation. |
| NFR-06 | All user-rendered values use EJS `<%= %>`; CSP script-src allows only `'self'` and per-request nonces. |
| NFR-07 | UI targets WCAG 2.2 AA: 4.5:1 text contrast, keyboard reachability, visible focus, labels and text errors. |
| NFR-08 | The home page and report list remain usable at 200% zoom and 360 px width. |
| NFR-09 | `npm run check` completes in under 10 s and compiles all 57 EJS templates. |
| NFR-10 | Reports are retained for one academic year, then archived/purged of personal data except allowed statistics. |
| NFR-11 | Errors show a reference ID to the user and the full stack only in server logs. |
| NFR-12 | `npm audit --audit-level=high` must report zero high/critical findings before release. |

## 6. Use cases (main + exception paths)

**UC-01 — Report a lost item (student).** Main: sign in → open new report → choose Lost → fill fields → submit → 303 to detail with reference. Exceptions: blank required field → 422 with values preserved; DB unavailable → generic 500 with ref ID and no data written; session expired → redirect to `/sign-in?next=/reports/new`; duplicate concurrent reference → transaction rollback and retry-safe form.

**UC-02 — Recover an item (claimant).** Main: browse found reports → open detail → send claim with proof → wait for owner. Exceptions: duplicate claim → friendly rejection; proof too short → 422; report already returned → claim form unavailable; non-owner tries approve URL → 404.

**UC-03 — Moderate a guest report (staff).** Main: open `/admin/moderation` → review title/photo/contact → approve or reject. Exceptions: direct URL as student → redirect to sign-in; DB role downgraded after cookie issued → DB check denies access; rejected report must not appear in public matches.

## 7. Accessibility and inclusivity

- Labels use `<label for>`; errors use `role="alert"`, `aria-invalid` and `aria-describedby`.
- A skip link, `<main id="main">`, semantic headings, `aria-current`, `role="status"` flashes and `aria-live` chat are present.
- Status is text plus colour, never colour alone. Gender-fair wording is used; no gender field is collected unless a report needs it.
- Optional personal fields are never required for browsing; real-name fields are used instead of usernames where identity matters.
- Targets are at least 24×24 CSS px; primary actions aim for 44×44. Keyboard order follows DOM order and focus is visible via `:focus-visible`.
- Remaining gap: external WCAG audit and screen-reader matrix; recorded in `docs/ACCESSIBILITY_CHECKS.md`.

## 8. Technology and API inventory

Node.js ≥20 · Express 4 · EJS · MySQL 8 / MariaDB via mysql2/promise · vanilla CSS/JS · multer · helmet · dotenv · scrypt/HMAC from Node crypto · Brevo API (optional email) · Google Accounts link (external navigation only, not OAuth). No third-party JS framework. No AI service is used at runtime; matching is deterministic.

## 9. Out of scope (Won't)

Google OAuth into WhereITis, automated image recognition, SMS/push notifications, payments, public admin registration, cross-campus federated search, native mobile apps, editing another user's report, and storing credit-card or government ID data.

## 10. AI-use disclosure

AI-assisted drafting was used for documentation wording, schema rationale, privacy/accessibility copy and review questions. Every generated paragraph was edited against the actual code. See `docs/AI_ASSISTED_DEVELOPMENT.md` for the row-by-row log. No real student records, `.env`, passwords or tokens were supplied to AI tools.
