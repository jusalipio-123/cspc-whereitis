// models/adminModel.js
// CSPC WhereITis — queries used only by the admin console (routes/adminManage.js).
// Every query uses ? placeholders; nothing from the browser is concatenated into SQL.

const { pool } = require('../db');

async function badges() {
  const [rows] = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM reports WHERE submitter_type = 'guest' AND moderation_status = 'pending') AS guestPending,
       (SELECT COUNT(*) FROM claims cl
          JOIN reports r ON r.id = cl.report_id
         WHERE cl.status = 'pending' AND r.submitter_type = 'guest') AS claimsPending,
<<<<<<< HEAD
=======
       (SELECT COUNT(*) FROM guest_claim_requests WHERE status = 'pending') AS guestClaimsPending,
>>>>>>> 31ad91517da43db52cd8a089378967b9c39f04a8
       (SELECT COUNT(*) FROM belonging_alerts
         WHERE sender_user_id IS NULL AND awaiting_office_receipt = 1
           AND office_received_at IS NULL) AS qrAlertsPending`
  );
  return {
    guestPending: Number(rows[0].guestPending),
    claimsPending: Number(rows[0].claimsPending),
<<<<<<< HEAD
=======
    guestClaimsPending: Number(rows[0].guestClaimsPending),
>>>>>>> 31ad91517da43db52cd8a089378967b9c39f04a8
    qrAlertsPending: Number(rows[0].qrAlertsPending),
  };
}

// A user counts as "active now" if they opened a page in the last few minutes.
const ACTIVE_MINUTES = 5;

async function activeUsers() {
  const [rows] = await pool.query(
    `SELECT id, student_no, full_name, email, role, avatar_url, last_seen_at
       FROM users
      WHERE last_seen_at >= NOW() - INTERVAL ${ACTIVE_MINUTES} MINUTE
      ORDER BY last_seen_at DESC, id DESC
      LIMIT 100`
  );
  return rows;
}

async function counts() {
  const [rows] = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM reports) AS reportsTotal,
       (SELECT COUNT(*) FROM reports WHERE status = 'open' AND moderation_status = 'approved') AS reportsOpen,
       (SELECT COUNT(*) FROM reports WHERE moderation_status = 'rejected') AS reportsHidden,
       (SELECT COUNT(*) FROM report_comments) AS commentsTotal,
       (SELECT COUNT(*) FROM users) AS usersTotal,
       (SELECT COUNT(*) FROM users WHERE last_seen_at >= NOW() - INTERVAL ${ACTIVE_MINUTES} MINUTE) AS activeNow`
  );
  const r = rows[0];
  const out = {};
  Object.keys(r).forEach((k) => { out[k] = Number(r[k]); });
  return out;
}

function pageArgs(filters) {
  const perPage = Math.min(Math.max(Number(filters.perPage) || 25, 1), 100);
  const page = Math.max(Number(filters.page) || 1, 1);
  return { perPage, page, offset: (page - 1) * perPage };
}

// ---- Comments --------------------------------------------------------
async function listComments(filters = {}) {
  const { perPage, page, offset } = pageArgs(filters);
  const where = ['1 = 1'];
  const params = [];
  if (filters.q) {
    where.push('(rc.body LIKE ? OR u.full_name LIKE ? OR u.student_no LIKE ? OR r.reference_no LIKE ?)');
    const like = `%${filters.q}%`;
    params.push(like, like, like, like);
  }
  const from = `FROM report_comments rc
                JOIN reports r ON r.id = rc.report_id
                JOIN users u ON u.id = rc.user_id
                WHERE ${where.join(' AND ')}`;
  const [count] = await pool.query(`SELECT COUNT(*) AS total ${from}`, params);
  const [rows] = await pool.query(
    `SELECT rc.id, rc.body, rc.created_at, r.reference_no, r.title AS report_title,
            u.full_name AS author_name, u.student_no AS author_no, u.avatar_url AS author_avatar
       ${from}
      ORDER BY rc.created_at DESC, rc.id DESC
      LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );
  return { rows, total: Number(count[0].total), page, perPage };
}

async function deleteComment(id) {
  const [result] = await pool.query('DELETE FROM report_comments WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

// ---- Reports ---------------------------------------------------------
// Hard delete. Claims, comments, status history, bookmarks, notifications and
// message threads for the report are removed by ON DELETE CASCADE.
async function deleteReport(id) {
  const [result] = await pool.query('DELETE FROM reports WHERE id = ?', [id]);
  return result.affectedRows > 0;
}

// Hide = take the report off every public page without deleting it. Public
// queries only show moderation_status = 'approved'.
async function setVisibility(id, visible, adminId, note) {
  const [result] = await pool.query(
    `UPDATE reports
        SET moderation_status = ?, moderated_by = ?, moderated_at = NOW(), moderation_note = ?
      WHERE id = ? AND (? = 0 OR submitter_type <> 'guest' OR office_received_at IS NOT NULL)`,
    [visible ? 'approved' : 'rejected', adminId, note, id, visible ? 1 : 0]
  );
  return result.affectedRows > 0;
}

// ---- Users -----------------------------------------------------------
async function listUsers(filters = {}) {
  const { perPage, page, offset } = pageArgs(filters);
  const where = ['1 = 1'];
  const params = [];
  if (filters.role) { where.push('u.role = ?'); params.push(filters.role); }
  if (filters.q) {
    where.push('(u.full_name LIKE ? OR u.email LIKE ? OR u.student_no LIKE ?)');
    const like = `%${filters.q}%`;
    params.push(like, like, like);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const [count] = await pool.query(`SELECT COUNT(*) AS total FROM users u ${whereSql}`, params);
  const [rows] = await pool.query(
    `SELECT u.id, u.student_no, u.full_name, u.email, u.role, u.avatar_url, u.email_verified_at, u.created_at, u.last_seen_at,
            (SELECT COUNT(*) FROM reports r WHERE r.user_id = u.id) AS report_count
       FROM users u
       ${whereSql}
      ORDER BY u.created_at DESC, u.id DESC
      LIMIT ? OFFSET ?`,
    [...params, perPage, offset]
  );
  return { rows, total: Number(count[0].total), page, perPage };
}

// Delete an account and everything it owns (reports with their claims/comments/history,
// the user's own claims, comments and messages). Admin accounts are protected.
// Returns { ok, reason, files } - files are upload paths to clean off disk afterwards.
async function deleteUser(id) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[user]] = await conn.query('SELECT id, role, avatar_url FROM users WHERE id = ? FOR UPDATE', [id]);
    if (!user) { await conn.rollback(); return { ok: false, reason: 'missing' }; }
    if (user.role === 'admin') { await conn.rollback(); return { ok: false, reason: 'protected' }; }
    const [photos] = await conn.query('SELECT photo_url FROM reports WHERE user_id = ? AND photo_url IS NOT NULL', [id]);
    await conn.query('DELETE FROM reports WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM claims WHERE claimant_user_id = ?', [id]);
    await conn.query('DELETE FROM report_comments WHERE user_id = ?', [id]);
    await conn.query('DELETE FROM messages WHERE sender_user_id = ?', [id]);
    await conn.query('DELETE FROM conversations WHERE owner_user_id = ? OR starter_user_id = ?', [id, id]);
    await conn.query('DELETE FROM sessions WHERE user_id = ?', [id]).catch(() => {});
    const [res] = await conn.query("DELETE FROM users WHERE id = ? AND role <> 'admin'", [id]);
    await conn.commit();
    return { ok: res.affectedRows > 0, files: [user.avatar_url].concat(photos.map((p) => p.photo_url)).filter(Boolean) };
  } catch (err) {
    await conn.rollback().catch(() => {});
    // 1451 = still referenced (e.g. a staff member who changed the status of other people's reports)
    if (err && err.errno === 1451) return { ok: false, reason: 'in_use' };
    throw err;
  } finally {
    conn.release();
  }
}

// Admin accounts can never be created or changed here: the admin role comes
// only from ADMIN_EMAILS (see lib/migrate.js) or a manual SQL update.
async function setUserRole(id, role) {
  if (!['user', 'staff', 'teacher'].includes(role)) return false;
  const [result] = await pool.query(
    "UPDATE users SET role = ? WHERE id = ? AND role <> 'admin'",
    [role, id]
  );
  return result.affectedRows > 0;
}

module.exports = {
  badges, counts, activeUsers, ACTIVE_MINUTES, listComments, deleteComment,
  deleteReport, setVisibility, listUsers, setUserRole, deleteUser,
};
