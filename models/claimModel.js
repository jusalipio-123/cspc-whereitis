// models/claimModel.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// All claim reads/writes. Every query uses ? placeholders.
// -----------------------------------------------------------------------
// Cookie format: <userId>.<studentNo>.<expiresAtMs>.<hmacSha256Signature>
// The HMAC is computed over "<userId>.<studentNo>.<expiresAtMs>" using
// PROCESS_SECRET from .env. Any tampering invalidates the signature and
// the identity is treated as null.
const { pool } = require('../db');

const DETAIL_SELECT = `
  SELECT
    cl.*,
    r.reference_no, r.title AS report_title, r.kind AS report_kind, r.status AS report_status,
    u.full_name AS claimant_name, u.student_no AS claimant_student_no, u.avatar_url AS claimant_avatar
  FROM claims cl
  JOIN reports r ON r.id = cl.report_id
  JOIN users u   ON u.id = cl.claimant_user_id
`;

// create: inserts a new claim; the UNIQUE (report_id, claimant_user_id) key enforces "one claim per user per report" at the database level.
async function create(data) {
  const conn = await pool.getConnection();
  try {
<<<<<<< HEAD
    const [result] = await pool.execute(
      `INSERT INTO claims (report_id, claimant_user_id, proof_text, distinguishing_features, verification_answer, status)
       VALUES (?, ?, ?, ?, ?, 'pending')`,
      [data.report_id, data.claimant_user_id, data.proof_text, data.distinguishing_features, data.verification_answer || null]
=======
    await conn.beginTransaction();
    const [reports] = await conn.execute(
      `SELECT kind, status, moderation_status
         FROM reports
        WHERE id = ?
        FOR UPDATE`,
      [data.report_id]
>>>>>>> 31ad91517da43db52cd8a089378967b9c39f04a8
    );
    const report = reports[0];
    if (!report || report.kind !== 'found' || report.moderation_status !== 'approved'
        || !['open', 'matched'].includes(report.status)) {
      throw new Error('This report is no longer accepting claims.');
    }

    const [result] = await conn.execute(
      `INSERT INTO claims (report_id, claimant_user_id, proof_text, distinguishing_features, verification_answer, status)
       VALUES (?, ?, ?, ?, ?, 'pending')`,
      [data.report_id, data.claimant_user_id, data.proof_text, data.distinguishing_features, data.verification_answer || null]
    );
    await conn.commit();
    return findById(result.insertId);
  } catch (err) {
    await conn.rollback();
    // MySQL error 1062 = duplicate entry, i.e. the UNIQUE key fired —
    // translate the low-level driver error into a message a student
    // will actually understand, instead of leaking a raw SQL error.
    if (err.errno === 1062) {
      throw new Error('You have already filed a claim on this report.');
    }
    throw err;
  } finally {
    conn.release();
  }
}

// findById: single claim detail, joined with its report and claimant for display.
async function findById(id) {
  const [rows] = await pool.execute(`${DETAIL_SELECT} WHERE cl.id = ?`, [id]);
  return rows[0] || null;
}

// findByReportAndUser: used before insert to detect an existing claim (friendlier pre-check than waiting for the duplicate-key error).
async function findByReportAndUser(reportId, userId) {
  const [rows] = await pool.execute(
    'SELECT * FROM claims WHERE report_id = ? AND claimant_user_id = ?',
    [reportId, userId]
  );
  return rows[0] || null;
}

// listByReport: every claim ever filed on one report, newest first — shown to the report owner.
async function listByReport(reportId) {
  const [rows] = await pool.execute(
    `${DETAIL_SELECT} WHERE cl.report_id = ? ORDER BY cl.created_at DESC`,
    [reportId]
  );
  return rows;
}

// listForOwner: claims other people filed on reports this user uploaded,
// pending ones first. This is the owner's review queue.
async function listForOwner(ownerUserId) {
  const [rows] = await pool.execute(
    `${DETAIL_SELECT} WHERE r.user_id = ?
     ORDER BY (cl.status = 'pending') DESC, cl.created_at DESC`,
    [ownerUserId]
  );
  return rows;
}

// listByUser: powers "My Reports" — claims a given identity has filed on other people's found reports.
async function listByUser(userId) {
  const [rows] = await pool.execute(
    `${DETAIL_SELECT} WHERE cl.claimant_user_id = ?
       AND NOT (r.status = 'archived' AND COALESCE(r.archived_reason, '') = 'withdrawn by owner')
     ORDER BY cl.created_at DESC`,
    [userId]
  );
  return rows;
}

// Approves one claim and auto-rejects every other pending claim on the
// same report, in ONE transaction, then marks the report 'returned' (to the claimant) and
// writes a history row. See FR-06.
async function approve(claimId, decidedBy, note = null) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [claimRefs] = await conn.execute(
      'SELECT report_id FROM claims WHERE id = ?',
      [claimId]
    );
    if (claimRefs.length === 0) {
      throw new Error('Claim not found.');
    }

    const [reportRows] = await conn.execute(
      'SELECT status FROM reports WHERE id = ? FOR UPDATE',
      [claimRefs[0].report_id]
    );
    if (reportRows.length === 0) {
      throw new Error('Report not found.');
    }
    if (!['open', 'matched'].includes(reportRows[0].status)) {
      throw new Error('This report is already closed.');
    }

    const [claimRows] = await conn.execute(
      'SELECT * FROM claims WHERE id = ? AND report_id = ? FOR UPDATE',
      [claimId, claimRefs[0].report_id]
    );
    if (claimRows.length === 0) {
      throw new Error('Claim not found.');
    }
    const claim = claimRows[0];
    if (claim.status !== 'pending') {
      throw new Error('This claim was already decided.');
    }

    await conn.execute(
      `UPDATE claims SET status = 'approved', decided_by = ?, decided_at = NOW(), decision_note = ?
       WHERE id = ?`,
      [decidedBy, note, claimId]
    );

    await conn.execute(
      `UPDATE claims
       SET status = 'rejected', decided_by = ?, decided_at = NOW(),
           decision_note = 'Another claim was approved'
       WHERE report_id = ? AND id != ? AND status = 'pending'`,
      [decidedBy, claim.report_id, claimId]
    );

    const fromStatus = reportRows[0].status;

    const [claimantRows] = await conn.execute(
      'SELECT full_name FROM users WHERE id = ?',
      [claim.claimant_user_id]
    );
    const claimantName = (claimantRows[0] && claimantRows[0].full_name) || 'Claimant';

    await conn.execute(
      `UPDATE reports SET status = 'returned', returned_to = ?, returned_at = NOW() WHERE id = ?`,
      [claimantName.slice(0, 120), claim.report_id]
    );

    await conn.execute(
      `INSERT INTO report_status_history (report_id, from_status, to_status, changed_by, note)
       VALUES (?, ?, 'returned', ?, 'Claim approved, item returned')`,
      [claim.report_id, fromStatus, decidedBy]
    );

    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// reject: decides a single claim as rejected; the report's own status is left untouched.
async function reject(claimId, decidedBy, note = null) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [claimRows] = await conn.execute(
      'SELECT * FROM claims WHERE id = ? FOR UPDATE',
      [claimId]
    );
    if (claimRows.length === 0) {
      throw new Error('Claim not found.');
    }
    if (claimRows[0].status !== 'pending') {
      throw new Error('This claim was already decided.');
    }

    await conn.execute(
      `UPDATE claims SET status = 'rejected', decided_by = ?, decided_at = NOW(), decision_note = ?
       WHERE id = ?`,
      [decidedBy, note, claimId]
    );

    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// listPending: claims waiting for a staff/admin decision. Used by both the
// staff dashboard and the admin "approvals" area.
async function listPending() {
  const [rows] = await pool.execute(
    `SELECT cl.*, r.reference_no, r.title AS report_title, r.kind AS report_kind,
            r.photo_url AS report_photo, r.status AS report_status,
            u.full_name AS claimant_name, u.email AS claimant_email,
            u.student_no AS claimant_student_no, u.avatar_url AS claimant_avatar
       FROM claims cl
       JOIN reports r ON r.id = cl.report_id
       JOIN users u ON u.id = cl.claimant_user_id
      WHERE cl.status = 'pending'
        AND r.submitter_type = 'guest'
      ORDER BY cl.created_at ASC, cl.id ASC`
  );
  return rows;
}

// countPendingForOwner: claims on this user's reports that still need their
// decision. Used by the nav badge via middleware/navInfo.js.
async function countPendingForOwner(userId) {
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n
       FROM claims cl
       JOIN reports r ON r.id = cl.report_id
      WHERE r.user_id = ? AND cl.status = 'pending'`,
    [userId]
  );
  return rows[0].n;
}

module.exports = {
  create,
  findById,
  findByReportAndUser,
  listByReport,
  listForOwner,
  listByUser,
  listPending,
  countPendingForOwner,
  approve,
  reject,
};