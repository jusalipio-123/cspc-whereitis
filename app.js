// app.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Exports the configured Express app. Does NOT call app.listen() — that
// is server.js's job, so this file can also be required by a future test
// suite (Week 15) without binding a port.
// -----------------------------------------------------------------------

// All dates in this app are Philippine Standard Time (UTC+08:00).
process.env.TZ = 'Asia/Manila';
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const helmet = require('helmet');
const db = require('./db');

const app = express();

// Behind the host's reverse proxy: trust 1 hop so req.ip is the visitor and
// req.protocol reflects HTTPS (needed by the login limiter, anti-spam, Secure cookies).
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.icons = require('./views/partials/icons.js');
// Exposed to every EJS template so the Google button only renders when a real
// Client ID has been configured. Never treat this as a secret.
app.locals.googleClientId = process.env.GOOGLE_CLIENT_ID || '';
// Public Cloudflare Turnstile site key (empty = CAPTCHA widget not rendered).
app.locals.captchaSiteKey = require('./lib/captcha').enabled ? require('./lib/captcha').SITE_KEY : '';

// ---------------------------------------------------------------------
// Browser security headers (Week 12 OWASP checklist).
// A fresh nonce is generated per request and injected into inline scripts by
// middleware/csrf.js, so the CSP stays strict without 'unsafe-inline' for JS.
// Inline style attributes are still allowed because several card partials
// set progress-bar widths from server data; those values are numeric only.
// ---------------------------------------------------------------------
app.use((req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
  next();
});
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      formAction: ["'self'"],
      scriptSrc: ["'self'", (req, res) => `'nonce-${res.locals.cspNonce}'`, 'https://accounts.google.com', 'https://challenges.cloudflare.com'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
      fontSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'https://accounts.google.com', 'https://challenges.cloudflare.com'],
      frameSrc: ['https://accounts.google.com', 'https://challenges.cloudflare.com'],
      upgradeInsecureRequests: [],
    },
  },
  hsts: process.env.NODE_ENV === 'production'
    ? { maxAge: 15552000, includeSubDomains: true, preload: true }
    : false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  frameguard: { action: 'deny' },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false,
}));

// Date helpers for every view (Philippine Standard Time).
const phTime = require('./lib/time');
app.locals.fmtDate = phTime.fmtDate;
app.locals.fmtDateTime = phTime.fmtDateTime;
app.locals.phParts = phTime.parts;
app.locals.todayISO = phTime.todayISO;
app.locals.isoDate = phTime.isoDate;
// Configurable holding period (env var was documented but previously unused).
app.locals.holdingPeriodDays = Number(process.env.HOLDING_PERIOD_DAYS) > 0
  ? Number(process.env.HOLDING_PERIOD_DAYS)
  : 90;

// ---------------------------------------------------------------------
// Body parsing + static assets
// ---------------------------------------------------------------------
// ---------------------------------------------------------------------
// Security headers (helmet-style, dependency-free). CSP is permissive enough
// for the inline scripts/styles the templates rely on, while still blocking
// framing and MIME sniffing.
// ---------------------------------------------------------------------
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://accounts.google.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https:",
    "font-src 'self' data:",
    "connect-src 'self' https://accounts.google.com",
    "frame-src https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  res.setHeader('Content-Security-Policy', csp);
  next();
});


app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
// Client-side QR decoder (jsQR) served locally so CSP script-src 'self' holds.
app.get('/js/vendor/jsQR.js', (req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules/jsqr/dist/jsQR.js'), { maxAge: '1d' });
});
// Dynamic pages depend on the login cookie: never let a CDN/browser cache them.
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Cookie');
  next();
});
// ---------------------------------------------------------------------
// Global middleware — logger, flash, identity, unread badge.
//
// These requires are deliberately NOT guarded. A missing or broken module
// must stop the boot: silently skipping identity would turn every protected
// route into a public one, and silently skipping a router would leave the
// app looking healthy while whole features 404.
// ---------------------------------------------------------------------
app.use(require('./middleware/logger'));
app.use(require('./middleware/flash'));
app.use(require('./middleware/identity').optionalIdentity);
app.use(require('./middleware/csrf').middleware); // must run after identity (cookie jar) and after body parsing
app.use(require('./middleware/unread'));

// Expose req.identity to every view, plus the current path for the nav's
// sign-out "return here" hidden field.
app.use((req, res, next) => {
  res.locals.identity = req.identity;
  res.locals.currentPath = req.originalUrl;
  next();
});

// ---------------------------------------------------------------------
// Same-origin guard for state-changing requests. Browsers send Origin on
// form POSTs; a value from another host means a cross-site attempt to use
// the visitor's cookie. Requests without Origin (curl, health checks,
// server-to-server calls) are unaffected. This is defence in depth behind
// the per-form CSRF token issued by middleware/csrf.js.
// ---------------------------------------------------------------------
app.use((req, res, next) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const origin = req.get('origin');
  if (!origin) return next();

  let sameOrigin = false;
  try {
    sameOrigin = new URL(origin).host.toLowerCase() === String(req.get('host') || '').toLowerCase();
  } catch (err) {
    sameOrigin = false;
  }
  if (!sameOrigin) return res.status(403).render('errors/403', { title: 'Forbidden' });
  return next();
});

// ---------------------------------------------------------------------
// Human gate: visitors pass a one-time Turnstile check (/verify) before using
// the site. Off automatically when the Turnstile keys are not configured.
// ---------------------------------------------------------------------
const humanGate = require('./middleware/humanGate');
app.use(humanGate.router);
app.use(humanGate.gate);

// ---------------------------------------------------------------------
// Routes — each router is mounted exactly once. The more specific
// /admin/moderation mount comes before /admin so it wins on prefix match.
// ---------------------------------------------------------------------
app.use('/', require('./routes/home'));
app.use('/', require('./routes/nexus'));
app.use('/', require('./routes/assistant'));
app.use('/auth/google', require('./routes/googleAuth'));
app.use('/reports', require('./routes/reports'));
app.use('/claims', require('./routes/claims'));
app.use('/belongings', require('./routes/belongings'));
app.use('/qr', require('./routes/qr'));
app.use('/', require('./routes/myReports'));

app.use('/admin', require('./routes/adminManage'));
app.use('/admin/map', require('./routes/adminMap'));
app.use('/admin/login', require('./routes/adminAuth'));
app.use('/admin/moderation', require('./routes/moderation'));
app.use('/admin', require('./routes/admin'));

app.use('/notifications', require('./routes/notifications'));
app.use('/messages', require('./routes/messages'));
app.use('/', require('./routes/pages'));

// ---------------------------------------------------------------------
// GET /health
// Returns a small JSON status blob. Intentionally has NO auth/identity
// requirement: uptime monitors, load balancers, and lab TAs checking
// "is the server even up" must be able to hit this without a student
// number + PIN. It reveals nothing sensitive — just process uptime and
// whether the DB ping succeeded — so leaving it open is not a privacy
// or security concern at this scope.
// ---------------------------------------------------------------------
app.get('/health', async (req, res) => {
  try {
    await db.ping();
    res.status(200).json({ status: 'ok', uptime: process.uptime(), db: 'up', google: process.env.GOOGLE_CLIENT_ID ? 'configured' : 'missing' });
  } catch (err) {
    res.status(503).json({ status: 'degraded', uptime: process.uptime(), db: 'down' });
  }
});

// ---------------------------------------------------------------------
// 404 handler — registered after all routers so it only catches requests
// nothing above matched. Renders a real page, never a stack trace.
// ---------------------------------------------------------------------
app.use((req, res) => {
  if (String(req.originalUrl || '').startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.status(404).render('errors/404', { title: 'Not found' });
});

// ---------------------------------------------------------------------
// 4-argument error handler — MUST be registered last. Express identifies
// an error-handling middleware purely by its arity (err, req, res, next).
// The client never receives err.stack or err.message directly — only a
// generic message plus a short reference id for support.
// ---------------------------------------------------------------------
app.use((err, req, res, next) => {
  const refId = crypto.randomUUID();
  console.error(`[error] ref=${refId} ${req.method} ${req.originalUrl}`, err.stack);
  if (String(req.originalUrl || '').startsWith('/api/')) {
    return res.status(500).json({ error: 'Something went wrong', refId });
  }
  res.status(500).render('errors/500', {
    title: 'Something went wrong',
    refId,
  });
});

module.exports = app;
