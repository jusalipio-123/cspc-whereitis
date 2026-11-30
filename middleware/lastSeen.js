// middleware/lastSeen.js
// Records when a signed-in user last opened a page, so admins can see who is active right now.
// Throttled to one database write per user per minute, and never slows or breaks a request.
const { pool } = require('../db');

const EVERY_MS = 60 * 1000;
const lastWrite = new Map();      // userId -> time of our last write

function lastSeen(req, res, next) {
  const id = req.identity && req.identity.userId;
  // Only real page visits count: not assets, uploads or background API polling.
  if (id && req.method === 'GET' && !/^\/(css|js|img|uploads|vendor|api|qr)\b/.test(req.path) && !/\.\w{2,5}$/.test(req.path)) {
    const now = Date.now();
    if (now - (lastWrite.get(id) || 0) >= EVERY_MS) {
      lastWrite.set(id, now);
      pool.execute('UPDATE users SET last_seen_at = NOW() WHERE id = ?', [id]).catch(() => { lastWrite.delete(id); });
    }
  }
  next();
}

module.exports = lastSeen;
