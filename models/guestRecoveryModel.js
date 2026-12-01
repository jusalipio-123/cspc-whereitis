// Private guest hand-ins for items linked to registered lost reports.

const { pool } = require('../db');
const officeReceipt = require('../lib/officeReceipt');
const receiptProof = require('../lib/receiptProof');

async function create(data) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [reports] = await connection.execute(
      `SELECT id, kind, status, moderation_status
         FROM reports
        WHERE id = ?
        FOR UPDATE`,
      [data.report_id]
    );
    const report = reports[0];
    if (!report || report.kind !== 'lost' || report.moderation_status !== 'approved'
        || !['open', 'matched'].includes(report.status)) {
      throw new Error('This lost report is no longer accepting found-item hand-ins.');
    }

    const [existing] = await connection.execute(
      `SELECT id
         FROM guest_recoveries
        WHERE report_id = ? AND status IN ('pending', 'received')
        LIMIT 1
        FOR UPDATE`,
      [data.report_id]
    );
    if (existing.length) {
      throw new Error('A found-item hand-in for this report is already being reviewed.');
    }

    const [result] = await connection.execute(
      `INSERT INTO guest_recoveries
         (report_id, finder_name, contact_info, found_location, found_on, submitter_ip_hash)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        data.report_id,
        data.finder_name,
        data.contact_info,
        data.found_location,
        data.found_on,
        data.submitter_ip_hash,
      ]
    );
    await connection.commit();
    return result.insertId;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function countRecentBySource(sourceHash, since) {
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n
       FROM guest_recoveries
      WHERE submitter_ip_hash = ? AND created_at >= ?`,
    [sourceHash, since]
  );
  return Number(rows[0].n);
}

async function listPending() {
  const [rows] = await pool.execute(
    `SELECT gr.id, gr.report_id, gr.finder_name, gr.contact_info, gr.found_location,
            gr.found_on, gr.created_at, r.reference_no, r.title AS report_title,
            r.user_id AS report_owner_id, owner.full_name AS report_owner_name
       FROM guest_recoveries gr
       JOIN reports r ON r.id = gr.report_id
       LEFT JOIN users owner ON owner.id = r.user_id
      WHERE gr.status = 'pending'
      ORDER BY gr.created_at ASC, gr.id ASC`
  );
  return rows;
}

async function confirmReceipt(id, staffId, location, proofType, proofReference) {
  const holdingLocation = officeReceipt.labelFor(location);
  if (!holdingLocation) throw new Error('Invalid office receipt location.');

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT gr.id, gr.report_id, gr.status, r.reference_no, r.title, r.user_id,
              gr.finder_name
         FROM guest_recoveries gr
         JOIN reports r ON r.id = gr.report_id
        WHERE gr.id = ?`,
      [id]
    );
    const recovery = rows[0];
    if (!recovery || recovery.status !== 'pending') {
      await connection.rollback();
      return null;
    }

    const [lockedReports] = await connection.execute(
      `SELECT kind, status, moderation_status
         FROM reports
        WHERE id = ?
        FOR UPDATE`,
      [recovery.report_id]
    );
    const report = lockedReports[0];
    if (!report || report.kind !== 'lost' || report.moderation_status !== 'approved'
        || !['open', 'matched'].includes(report.status)) {
      throw new Error('This lost report is no longer available for a hand-in.');
    }

    const [lockedRecoveries] = await connection.execute(
      'SELECT status FROM guest_recoveries WHERE id = ? FOR UPDATE',
      [id]
    );
    if (!lockedRecoveries[0] || lockedRecoveries[0].status !== 'pending') {
      await connection.rollback();
      return null;
    }

    const proofResult = proofType === 'paper_receipt'
      && String(proofReference || '').trim().toUpperCase() !== recovery.reference_no.toUpperCase()
      ? { ok: false, error: 'The paper receipt number does not match this lost report.' }
      : receiptProof.validate(proofType, proofReference, recovery.reference_no);
    if (!proofResult.ok) {
      await connection.rollback();
      return { proofError: proofResult.error };
    }

    await connection.execute(
      `UPDATE guest_recoveries
          SET status = 'received',
              office_received_location = ?,
              office_received_by = ?,
              office_received_at = NOW(),
              office_received_proof_type = ?,
              office_received_proof_ref = ?,
              decided_by = ?,
              decided_at = NOW()
        WHERE id = ? AND status = 'pending'`,
      [location, staffId, proofType, proofResult.value, staffId, id]
    );
    await connection.commit();
    return {
      report_id: recovery.report_id,
      reference_no: recovery.reference_no,
      title: recovery.title,
      report_owner_id: recovery.user_id,
      finder_name: recovery.finder_name,
      holding_location: holdingLocation,
    };
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function reject(id, staffId, note) {
  const [result] = await pool.execute(
    `UPDATE guest_recoveries
        SET status = 'rejected', decided_by = ?, decided_at = NOW(), decision_note = ?
      WHERE id = ? AND status = 'pending'`,
    [staffId, note, id]
  );
  return result.affectedRows > 0;
}

module.exports = { create, countRecentBySource, listPending, confirmReceipt, reject };
