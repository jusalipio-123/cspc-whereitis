// lib/captcha.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Cloudflare Turnstile (free CAPTCHA alternative). The browser widget puts a
// one-time token in the form field "cf-turnstile-response"; this module asks
// Cloudflare whether that token is genuine before the server does any work.
//
//   TURNSTILE_SITE_KEY    public, rendered in the page   (dash.cloudflare.com > Turnstile)
//   TURNSTILE_SECRET_KEY  private, server-side only
//
// If either key is missing the check is switched OFF (handy for local dev).
// A warning is printed at boot in production so it is never off by accident.
// -----------------------------------------------------------------------

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const FIELD = 'cf-turnstile-response';
const TIMEOUT_MS = 5000;

const SITE_KEY = process.env.TURNSTILE_SITE_KEY || '';
const SECRET_KEY = process.env.TURNSTILE_SECRET_KEY || '';
const enabled = Boolean(SITE_KEY && SECRET_KEY);

if (!enabled && process.env.NODE_ENV === 'production') {
  console.warn('[captcha] TURNSTILE_SITE_KEY / TURNSTILE_SECRET_KEY not set - CAPTCHA is DISABLED.');
}

const MSG_MISSING = 'Please complete the security check and try again.';
const MSG_FAILED = 'The security check failed. Please try again.';
const MSG_DOWN = 'We could not run the security check right now. Please try again in a moment.';

// verify: resolves { ok, message }. Never throws.
async function verify(req) {
  if (!enabled) return { ok: true };

  const body = req.body || {};
  const token = typeof body[FIELD] === 'string' ? body[FIELD] : '';
  if (!token) return { ok: false, message: MSG_MISSING };
  if (token.length > 2048) return { ok: false, message: MSG_FAILED };

  const params = new URLSearchParams({ secret: SECRET_KEY, response: token });
  if (req.ip) params.set('remoteip', req.ip);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const resp = await fetch(VERIFY_URL, { method: 'POST', body: params, signal: ctrl.signal });
    if (!resp.ok) return { ok: false, message: MSG_DOWN };
    const data = await resp.json();
    return data && data.success ? { ok: true } : { ok: false, message: MSG_FAILED };
  } catch (err) {
    console.error('[captcha] verify error:', err && err.message);
    return { ok: false, message: MSG_DOWN };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { enabled, SITE_KEY, FIELD, verify };
