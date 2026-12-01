// models/guestClaimRequestModel.js
// Public in-person claim requests submitted by people without accounts.

const { pool } = require('../db');

async function create(data) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [reports] = await conn.execute(
      `SELECT id, kind, status, moderation_status
         FROM reports
        WHERE id = ?
        FOR UPDATE`,
      [data.report_id]
    );
    const report = reports[0];
    if (!report || report.kind !== 'found' || report.moderation_status !== 'approved'
        || !['open', 'matched'].includes(report.status)) {
      throw new Error('This report is no longer accepting in-person claim requests.');
    }

    const [result] = await conn.execute(
      `INSERT INTO guest_claim_requests (
         report_id, claimant_name, contact_info, proof_text, distinguishing_features,
         verification_answer, submitter_ip_hash
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        data.report_id,
        data.claimant_name,
        data.contact_info || null,
        data.proof_text,
        data.distinguishing_features,
        data.verification_answer || null,
        data.submitter_ip_hash,
      ]
    );
    await conn.commit();
    return result.insertId;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function countRecentBySource(sourceHash, since) {
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n
       FROM guest_claim_requests
      WHERE submitter_ip_hash = ? AND created_at >= ?`,
    [sourceHash, since]
  );
  return Number(rows[0].n);
}

async function listPending() {
  const [rows] = await pool.execute(
    `SELECT g.id, g.report_id, g.claimant_name, g.contact_info, g.proof_text, g.distinguishing_features,
            g.verification_answer, g.created_at,
            r.reference_no, r.title AS report_title, r.status AS report_status,
            r.user_id AS report_owner_id, owner.full_name AS report_owner_name
       FROM guest_claim_requests g
       JOIN reports r ON r.id = g.report_id
       LEFT JOIN users owner ON owner.id = r.user_id
      WHERE g.status = 'pending'
      ORDER BY g.created_at ASC, g.id ASC`
  );
  return rows;
}

async function confirmHandover(requestId, staffId) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [requestRows] = await conn.execute(
      `SELECT id, report_id, claimant_name, status
         FROM guest_claim_requests
        WHERE id = ?`,
      [requestId]
    );
    const request = requestRows[0];
    if (!request) throw new Error('In-person claim request not found.');

    const [reports] = await conn.execute(
      `SELECT id, reference_no, title, user_id, kind, status, moderation_status
         FROM reports
        WHERE id = ?
        FOR UPDATE`,
      [request.report_id]
    );
    const report = reports[0];
    if (!report || report.kind !== 'found' || report.moderation_status !== 'approved'
        || !['open', 'matched'].includes(report.status)) {
      throw new Error('This report is already closed or is no longer available.');
    }

    const [lockedRequests] = await conn.execute(
      `SELECT id, status
         FROM guest_claim_requests
        WHERE id = ? AND report_id = ?
        FOR UPDATE`,
      [requestId, report.id]
    );
    if (!lockedRequests.length || lockedRequests[0].status !== 'pending') {
      throw new Error('This in-person claim request was already reviewed.');
    }

    const [registeredClaims] = await conn.execute(
      `SELECT id, claimant_user_id
         FROM claims
        WHERE report_id = ? AND status = 'pending'
        ORDER BY id
        FOR UPDATE`,
      [report.id]
    );

    await conn.execute(
      `UPDATE claims
          SET status = 'rejected', decided_by = ?, decided_at = NOW(),
              decision_note = 'Item was handed over in person after staff verification'
        WHERE report_id = ? AND status = 'pending'`,
      [staffId, report.id]
    );
    await conn.execute(
      `UPDATE guest_claim_requests
          SET status = 'rejected', decided_by = ?, decided_at = NOW(),
              decision_note = 'Another in-person claimant received the item'
        WHERE report_id = ? AND id <> ? AND status = 'pending'`,
      [staffId, report.id, requestId]
    );
    await conn.execute(
      `UPDATE guest_claim_requests
          SET status = 'approved', decided_by = ?, decided_at = NOW(),
              decision_note = 'Identity and in-person handover verified by staff'
        WHERE id = ? AND status = 'pending'`,
      [staffId, requestId]
    );
    await conn.execute(
      `UPDATE reports
          SET status = 'returned', returned_to = ?, returned_at = NOW()
        WHERE id = ? AND status IN ('open', 'matched')`,
      [request.claimant_name, report.id]
    );
    await conn.execute(
      `INSERT INTO report_status_history (report_id, from_status, to_status, changed_by, note)
       VALUES (?, ?, 'returned', ?, 'Guest in-person claim verified and item handed over')`,
      [report.id, report.status, staffId]
    );
    await conn.commit();
    return {
      report_id: report.id,
      reference_no: report.reference_no,
      title: report.title,
      report_owner_id: report.user_id,
      claimant_name: request.claimant_name,
      rejected_claimants: registeredClaims.map((claim) => ({
        claim_id: claim.id,
        user_id: claim.claimant_user_id,
      })),
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function reject(requestId, staffId, note) {
  const [result] = await pool.execute(
    `UPDATE guest_claim_requests
        SET status = 'rejected', decided_by = ?, decided_at = NOW(), decision_note = ?
      WHERE id = ? AND status = 'pending'`,
    [staffId, note, requestId]
  );
  return result.affectedRows > 0;
}

module.exports = { create, countRecentBySource, listPending, confirmHandover, reject };
