// models/commentModel.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Report comments (FR-12). Every query uses ? placeholders.
// -----------------------------------------------------------------------

const { pool } = require('../db');

// create: adds a comment from any signed-in user onto a report.
async function create(data) {
  const [result] = await pool.execute(
    'INSERT INTO report_comments (report_id, user_id, body) VALUES (?, ?, ?)',
    [data.report_id, data.user_id, data.body]
  );
  return result.insertId;
}

// listByReport: every comment on a report, oldest first (reading order), joined with the commenter's name.
async function listByReport(reportId) {
  const [rows] = await pool.execute(
    `SELECT rc.*, u.full_name AS commenter_name, u.avatar_url AS commenter_avatar, u.role AS commenter_role
     FROM report_comments rc
     JOIN users u ON u.id = rc.user_id
     WHERE rc.report_id = ?
     ORDER BY rc.created_at ASC`,
    [reportId]
  );
  return rows;
}

// hasCommented: true when this user has left at least one comment on the report.
// The "Message" button on a comment only works for people who commented (or the poster),
// so strangers cannot be messaged out of nowhere.
async function hasCommented(reportId, userId) {
  const [rows] = await pool.execute(
    'SELECT 1 FROM report_comments WHERE report_id = ? AND user_id = ? LIMIT 1',
    [reportId, userId]
  );
  return rows.length > 0;
}

module.exports = { create, listByReport, hasCommented };