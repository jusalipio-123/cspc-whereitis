// models/notificationModel.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// In-app notifications for registered users. Every query uses ? placeholders.
// -----------------------------------------------------------------------

const { pool } = require('../db');
const notifyEmail = require('../lib/notifyEmail');

// create: never throws into the caller. A failed notification must not undo
// the real action (filing a claim, changing a status) that triggered it.
async function create({ user_id, type, report_id = null, body, link }) {
  if (!user_id) return null; // nobody to notify
  try {
    const [result] = await pool.execute(
      'INSERT INTO notifications (user_id, type, report_id, body, link) VALUES (?, ?, ?, ?, ?)',
      [user_id, type, report_id, String(body).slice(0, 255), link]
    );
    // Also email the user. Fire and forget: it never delays or fails the request.
    notifyEmail.queue(result.insertId, { user_id, type, body: String(body).slice(0, 255), link });
    return result.insertId;
  } catch (err) {
    console.error('[notifications] could not create notification:', err.message);
    return null;
  }
}

async function notifyStaffOfGuestReport(report) {
  const body = `New guest report awaiting review: ${report.title} (${report.reference_no})`.slice(0, 255);
  try {
    const [result] = await pool.execute(
      `INSERT INTO notifications (user_id, type, report_id, body, link)
       SELECT id, 'guest_report_submitted', ?, ?, '/admin/moderation'
         FROM users
        WHERE role IN ('staff', 'admin')`,
      [report.id, body]
    );
    return result.affectedRows;
  } catch (err) {
    console.error('[notifications] could not notify staff about guest report:', err.message);
    return 0;
  }
}

async function notifyStaffOfGuestClaimRequest(request) {
  const body = `New in-person claim request for ${request.reference_no} from ${request.claimant_name}.`.slice(0, 255);
  try {
    const [result] = await pool.execute(
      `INSERT INTO notifications (user_id, type, report_id, body, link)
       SELECT id, 'guest_claim_submitted', ?, ?, '/admin/staff'
         FROM users
        WHERE role IN ('staff', 'admin')`,
      [request.report_id, body]
    );
    return result.affectedRows;
  } catch (err) {
    console.error('[notifications] could not notify staff about in-person claim:', err.message);
    return 0;
  }
}

async function notifyStaffOfGuestRecovery(recovery) {
  const body = `Guest found an item from ${recovery.reference_no}: ${recovery.title}. Verify the item at hand-in.`.slice(0, 255);
  try {
    const [result] = await pool.execute(
      `INSERT INTO notifications (user_id, type, report_id, body, link)
       SELECT id, 'guest_recovery', ?, ?, '/admin/staff#lost-recoveries'
         FROM users
        WHERE role IN ('staff', 'admin')`,
      [recovery.report_id, body]
    );
    return result.affectedRows;
  } catch (err) {
    console.error('[notifications] could not notify staff about guest recovery:', err.message);
    return 0;
  }
}

async function listByUser(userId, limit = 50) {
  const safe = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const [rows] = await pool.execute(
    `SELECT id, type, report_id, body, link, is_read, created_at
     FROM notifications WHERE user_id = ?
     ORDER BY is_read ASC, created_at DESC, id DESC LIMIT ?`,
    [userId, String(safe)]
  );
  return rows;
}

// unreadCount: with { excludeMessages: true } the 'message_received' rows are left out,
// because unread messages are counted (and shown) on the Messages side instead.
async function unreadCount(userId, opts) {
  const skipMessages = !!(opts && opts.excludeMessages);
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n FROM notifications
     WHERE user_id = ? AND is_read = 0${skipMessages ? " AND type <> 'message_received'" : ''}`,
    [userId]
  );
  return Number(rows[0].n);
}

// markRead / markAllRead: the user_id in the WHERE clause is the ownership
// check, so nobody can mark someone else's notification.
async function markRead(id, userId) {
  const [r] = await pool.execute(
    'UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [id, userId]);
  return r.affectedRows;
}

async function markAllRead(userId) {
  const [r] = await pool.execute(
    'UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0', [userId]);
  return r.affectedRows;
}

// markLinkRead: opening a message thread clears its notification(s).
async function markLinkRead(userId, link) {
  await pool.execute(
    'UPDATE notifications SET is_read = 1 WHERE user_id = ? AND link = ? AND is_read = 0',
    [userId, link]
  );
}

// listAll: read-only admin view of in-app notifications (no user content is
// changed here). Used by the admin dashboard's Notifications section.
async function listAll(limit = 100) {
  const safe = Math.min(Math.max(Number(limit) || 100, 1), 200);
  const [rows] = await pool.execute(
    `SELECT n.id, n.type, n.report_id, n.body, n.link, n.is_read, n.created_at,
            u.full_name AS recipient_name, u.email AS recipient_email
       FROM notifications n
       JOIN users u ON u.id = n.user_id
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT ?`,
    [String(safe)]
  );
  return rows;
}

// Email alert preference (users.email_notifications). On by default.
async function getEmailPref(userId) {
  const [rows] = await pool.execute('SELECT email_notifications FROM users WHERE id = ?', [userId]);
  return rows.length ? !!rows[0].email_notifications : true;
}

async function setEmailPref(userId, enabled) {
  const [r] = await pool.execute(
    'UPDATE users SET email_notifications = ? WHERE id = ?', [enabled ? 1 : 0, userId]);
  return r.affectedRows;
}

module.exports = {
  create, notifyStaffOfGuestReport, notifyStaffOfGuestClaimRequest, notifyStaffOfGuestRecovery,
  listByUser, listAll, unreadCount, markRead, markAllRead, markLinkRead,
  getEmailPref, setEmailPref,
};
