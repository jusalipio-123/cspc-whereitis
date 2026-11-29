// lib/qr.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Real scannable QR code generation and sticker tag-code helpers.
// Uses the pure-JS `qrcode` library so stickers and receipts work offline
// and without any third-party image CDN.
// -----------------------------------------------------------------------

const crypto = require('crypto');
const QRCode = require('qrcode');
const phTime = require('./time');

// Alphabet omits easily confused characters (0/O, 1/I/L) so students can
// type a code accurately if needed.
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

const TAG_CODE_RE = /^CSPC-LF-\d{4}-[A-Z0-9]{5,10}$/;
const REPORT_REF_RE = /^LF-\d{4}-\d{3,10}$/;
const ANY_CODE_RE = /^(?:CSPC-)?LF-\d{4}-[A-Z0-9]{3,10}$/;

function generateTagCode() {
  const year = String(phTime.parts().year || new Date().getFullYear());
  let suffix = '';
  for (let i = 0; i < 5; i++) {
    suffix += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return `CSPC-LF-${year}-${suffix}`;
}

function normalizeCode(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;

  // Accept a full WhereITis URL like https://site/qr/CSPC-LF-2026-5T3D8
  // or https://site/reports/LF-2026-0001
  if (/^https?:\/\//i.test(s) || s.startsWith('/')) {
    try {
      const u = new URL(s, 'http://local.invalid');
      const m = /^\/(?:qr|reports)\/([A-Za-z0-9-]+)(?:\/.*)?$/i.exec(u.pathname);
      if (m) s = m[1];
    } catch (err) {
      return null;
    }
  }

  s = s.toUpperCase();
  if (!ANY_CODE_RE.test(s)) return null;
  return s;
}

function requestOrigin(req) {
  const host = req && typeof req.get === 'function' ? req.get('host') : '';
  if (host) {
    const proto = req.protocol || 'http';
    return `${proto}://${host}`;
  }
  return (process.env.APP_URL || 'http://localhost:' + (process.env.PORT || 3000)).replace(/\/+$/, '');
}

function qrTargetUrl(req, code) {
  return `${requestOrigin(req)}/qr/${encodeURIComponent(code)}`;
}

async function toSvg(text, opts = {}) {
  return QRCode.toString(String(text || ''), {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
    ...opts,
  });
}

module.exports = {
  TAG_CODE_RE,
  REPORT_REF_RE,
  ANY_CODE_RE,
  generateTagCode,
  normalizeCode,
  requestOrigin,
  qrTargetUrl,
  toSvg,
};