# Deployment record, incident response and turnover note (Week 16)

## Live deployment

| Item | Value |
|---|---|
| Public URL | `https://whereitis.xyz/sign-in` |
| Platform | Hostinger Node.js hosting, hPanel, hcdn |
| Repository | `https://github.com/jusalipio-123/cspc-whereitis.git`, branch `main` |
| Local fallback | `http://localhost:3000` (XAMPP Apache 80 + MySQL 3306 are not needed for Node on 3000 except the DB) |
| Required env | See `.env.example`: `DB_*`, `PROCESS_SECRET`, `STAFF_INVITE_CODE`, `APP_URL`, optional `BREVO_API_KEY` / `MAIL_FROM_*`, `DB_SSL` |
| Start command | `npm ci && npm start` (Node ≥20) |
| Health probe | `GET /health` → `{ status: 'ok', uptime, db: 'up' }` |

**Important:** the GitHub repo was updated to commit `dbf34ae` (“fix sign in and register”) and then hardened locally. The live Hostinger app was still serving the old markup at the time of this note because the **hosting account owner** had not redeployed. Only that owner can trigger hPanel → Websites → whereitis.xyz → Node.js/Deployments → Redeploy/Restart app, then purge Hostinger cache.

## Deployment order

1. Push a green `main` (`npm run check` and the test plan pass).
2. In hPanel select branch `main` / the intended commit and redeploy.
3. Confirm every env var exists in the host, never in Git. Set `APP_URL=https://whereitis.xyz` and `STAFF_INVITE_CODE` to a value known only to the department head.
4. Apply schema once (`schema.sql`) and allow `lib/migrate.js` to add idempotent columns on boot.
5. Open `/health`, then smoke test: fresh register → verify email → sign in → file report → staff status change → guest QR scan/report handoff with matching QR or paper receipt number → sign out → protected page redirect.
6. Purge cache and hard-refresh. Check `/sign-in` has the Google block and no “Administrator sign in” / “Back to home”.

## Rollback

Redeploy the previous known-good commit in hPanel, or locally `git checkout <previous-tag> && npm ci && npm start`. Database migrations are additive, so rolling back code does not require dropping columns. Never roll back by deleting user tables.

## Secret and account ownership

| Asset | Holder | Rotation |
|---|---|---|
| GitHub repo | Team lead `jusalipio-123` | Enable secret scanning + push protection |
| Hostinger hPanel | Hosting-account owner (not all group members) | Change password; add authorised members |
| MySQL credentials | Host owner / campus IT | Rotate in host env, then restart app |
| `PROCESS_SECRET` | Deployment owner | Generate 32 random bytes hex; rotating signs out all cookies |
| `STAFF_INVITE_CODE` | Department head | Change value in env and tell staff; no DB change needed |

If a secret leaks: **rotate first**, purge it from Git history, tell the team/instructor, then redeploy. Deleting a file later does not remove it from history.

## What breaks first / checklist

1. DB down → boot fails fast (`server.js`) and `/health` returns 503; check MySQL service and `DB_*`.
2. Missing `PROCESS_SECRET` → boot throws from `lib/hmac.js`; set a ≥32 char secret.
3. Emails not arriving → `BREVO_API_KEY` missing or sender unverified; links print to the Node terminal in development.
4. Live site unchanged after push → Hostinger was not redeployed; check the panel, not GitHub.
5. Staff signup rejected → `STAFF_INVITE_CODE` is empty (safe default) or the typed code is wrong.

## Backups and turnover

- Back up MySQL with `mysqldump -u <user> -p whereitis > backup-YYYY-MM-DD.sql` before any migration; store outside the repo.
- Uploaded photos live in `public/uploads/`; back up that folder with the DB.
- Last verified backup: **record the date after performing one**.
- First three actions for the next team: (1) obtain Hostinger access, (2) rotate secrets and confirm env, (3) run the live smoke test above and record results here.
