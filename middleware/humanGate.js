// middleware/humanGate.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// "Verify once, then browse." Before a visitor can use the site they must pass
// a Cloudflare Turnstile check on /verify. A signed cookie (whereitis_human)
// then lets them through for HUMAN_PASS_HOURS (default 12) without being asked
// again. The cookie is an HMAC of its own expiry, so it cannot be forged or
// extended; it is NOT tied to an IP, because phones change networks.
//
// Turned on automatically when the Turnstile keys are set (lib/captcha.js).
// Set HUMAN_GATE=off to keep the form-level captchas but drop this gate.
//
// Always reachable: /verify, /health, /robots.txt, /.well-known/*.
// Static files (css/js/img) are served before this runs, so /verify can load.
// Note: search-engine crawlers are gated too (they cannot solve the check).
// -----------------------------------------------------------------------

const express = require('express');
const hmac = require('../lib/hmac');
const captcha = require('../lib/captcha');

const COOKIE = 'whereitis_human';
const PASS_HOURS = Number(process.env.HUMAN_PASS_HOURS) || 12;
const PASS_MS = PASS_HOURS * 60 * 60 * 1000;
const enabled = captcha.enabled && String(process.env.HUMAN_GATE || '').toLowerCase() !== 'off';

function issuePass() {
  const exp = String(Date.now() + PASS_MS);
  return exp + '.' + hmac.sign('human.' + exp);
}

function hasPass(req) {
  const raw = req.cookies && req.cookies[COOKIE];
  const parts = String(raw || '').split('.');
  if (parts.length !== 2 || !/^\d+$/.test(parts[0])) return false;
  if (Number(parts[0]) <= Date.now()) return false;
  return hmac.verify('human.' + parts[0], parts[1]);
}

// Same-site relative paths only (no open redirect), and never back to /verify.
function safeNext(p) {
  const ok = typeof p === 'string' && p.startsWith('/') && !p.startsWith('//') &&
    !p.includes('://') && !p.includes('\\') && !/^\/verify(\/|\?|$)/.test(p);
  return ok ? p : '/';
}

function isExempt(path) {
  return path === '/health' || path === '/robots.txt' || path.startsWith('/.well-known/');
}

function gate(req, res, next) {
  if (!enabled || req.path === '/verify' || isExempt(req.path) || hasPass(req)) return next();

  // Scripts calling the API get a clear error instead of an HTML redirect.
  if (req.path.startsWith('/api/')) {
    return res.status(403).json({ error: 'verification_required' });
  }
  const back = req.method === 'GET' || req.method === 'HEAD' ? safeNext(req.originalUrl) : '/';
  return res.redirect(303, '/verify' + (back !== '/' ? '?next=' + encodeURIComponent(back) : ''));
}

function renderVerify(res, status, next, error) {
  return res.status(status).render('pages/verify', {
    title: 'Security check',
    next,
    error: error || '',
    passHours: PASS_HOURS,
  });
}

const router = express.Router();

router.get('/verify', (req, res) => {
  const next = safeNext(req.query.next);
  if (!enabled || hasPass(req)) return res.redirect(303, next);
  return renderVerify(res, 200, next);
});

router.post('/verify', async (req, res, nextFn) => {
  try {
    const next = safeNext(req.body && req.body.next);
    if (!enabled) return res.redirect(303, next);

    const human = await captcha.verify(req);
    if (!human.ok) return renderVerify(res, 422, next, human.message);

    res.cookie(COOKIE, issuePass(), {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: PASS_MS,
      path: '/',
    });
    return res.redirect(303, next);
  } catch (err) {
    return nextFn(err);
  }
});

module.exports = { gate, router, enabled };
