// models/belongingModel.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Tagged Items Vault & QR Sticker Scan Alerts.
// Users tag items ahead of time to receive a printable Digital QR Code
// Sticker (e.g. CSPC-LF-2026-5T3D8). Finders who scan the sticker see only
// safe public fields (`maskForPublic`) and can message the owner without
// seeing any private contact information or serial numbers.
// -----------------------------------------------------------------------

const { pool } = require('../db');
const qr = require('../lib/qr');
const officeReceipt = require('../lib/officeReceipt');
const receiptProof = require('../lib/receiptProof');

const BASE_SELECT = `
  SELECT b.*,
         u.full_name AS owner_name,
         CASE
           WHEN c.is_other = 1 AND b.category_other IS NOT NULL AND b.category_other <> ''
             THEN CONCAT('Other: ', b.category_other)
           ELSE c.name
         END AS category_name,
         c.slug AS category_slug,
         c.is_other AS category_is_other,
         r.reference_no AS linked_report_ref,
         r.status AS linked_report_status,
         (SELECT COUNT(*) FROM belonging_alerts ba
           WHERE ba.belonging_id = b.id AND ba.is_read = 0 AND ba.awaiting_office_receipt = 0) AS unread_alerts,
         (SELECT COUNT(*) FROM belonging_alerts ba
           WHERE ba.belonging_id = b.id AND ba.awaiting_office_receipt = 0) AS total_alerts
  FROM belongings b
  JOIN users u ON u.id = b.user_id
  JOIN categories c ON c.id = b.category_id
  LEFT JOIN reports r ON r.id = b.linked_report_id
`;

async function findByCode(tagCode) {
  const code = String(tagCode || '').trim().toUpperCase();
  if (!code) return null;
  const [rows] = await pool.execute(`${BASE_SELECT} WHERE b.tag_code = ?`, [code]);
  return rows[0] || null;
}

async function findById(id) {
  const [rows] = await pool.execute(`${BASE_SELECT} WHERE b.id = ?`, [id]);
  return rows[0] || null;
}

async function listByUser(userId) {
  const [rows] = await pool.execute(
    `${BASE_SELECT}
      WHERE b.user_id = ?
      ORDER BY FIELD(b.status, 'lost', 'safe', 'retired'), b.created_at DESC`,
    [userId]
  );
  return rows;
}

async function countByUser(userId) {
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n FROM belongings WHERE user_id = ? AND status <> 'retired'`,
    [userId]
  );
  return Number(rows[0] ? rows[0].n : 0);
}

async function create(data) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const tagCode = qr.generateTagCode();
    try {
      const [res] = await pool.execute(
        `INSERT INTO belongings
           (user_id, tag_code, title, category_id, category_other, brand_model,
            serial_or_mark, public_note, photo_url, show_photo_public)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          data.user_id,
          tagCode,
          data.title,
          data.category_id,
          data.category_other || null,
          data.brand_model || null,
          data.serial_or_mark || null,
          data.public_note || null,
          data.photo_url || null,
          data.show_photo_public ? 1 : 0,
        ]
      );
      return findById(res.insertId);
    } catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY' && attempt < 5) continue;
      throw err;
    }
  }
  throw new Error('Could not generate a unique QR tag code');
}

async function updateOwned(id, userId, data) {
  const [res] = await pool.execute(
    `UPDATE belongings
        SET title = ?,
            category_id = ?,
            category_other = ?,
            brand_model = ?,
            serial_or_mark = ?,
            public_note = ?,
            photo_url = ?,
            show_photo_public = ?
      WHERE id = ? AND user_id = ?`,
    [
      data.title,
      data.category_id,
      data.category_other || null,
      data.brand_model || null,
      data.serial_or_mark || null,
      data.public_note || null,
      data.photo_url || null,
      data.show_photo_public ? 1 : 0,
      id,
      userId,
    ]
  );
  return res.affectedRows > 0;
}

async function setStatus(id, userId, status) {
  if (!['safe', 'lost', 'retired'].includes(status)) return false;
  const [res] = await pool.execute(
    `UPDATE belongings SET status = ? WHERE id = ? AND user_id = ?`,
    [status, id, userId]
  );
  return res.affectedRows > 0;
}

async function linkReport(tagCode, userId, reportId) {
  const code = String(tagCode || '').trim().toUpperCase();
  if (!code || !reportId) return false;
  const [res] = await pool.execute(
    `UPDATE belongings
        SET linked_report_id = ?, status = 'lost'
      WHERE tag_code = ? AND user_id = ?`,
    [reportId, code, userId]
  );
  return res.affectedRows > 0;
}

async function removeOwned(id, userId) {
  const existing = await findById(id);
  if (!existing || existing.user_id !== userId) return null;
  const [res] = await pool.execute(
    `DELETE FROM belongings WHERE id = ? AND user_id = ?`,
    [id, userId]
  );
  return res.affectedRows > 0 ? existing : null;
}

// Strict privacy mask for public QR scans: never exposes user_id, email,
// phone, full name, or private serial_or_mark.
function maskForPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    tag_code: row.tag_code,
    title: row.title,
    category_name: row.category_name,
    category_slug: row.category_slug,
    brand_model: row.brand_model || null,
    public_note: row.public_note || null,
    photo_url: row.show_photo_public ? row.photo_url : null,
    status: row.status,
    linked_report_ref: row.linked_report_ref || null,
    linked_report_status: row.linked_report_status || null,
    created_at: row.created_at,
  };
}

async function createAlert(data) {
  const [res] = await pool.execute(
    `INSERT INTO belonging_alerts
       (belonging_id, sender_user_id, finder_name, finder_contact, found_location, message,
        sender_ip_hash, awaiting_office_receipt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.belonging_id,
      data.sender_user_id || null,
      data.finder_name || null,
      data.finder_contact || null,
      data.found_location || null,
      data.message,
      data.sender_ip_hash || null,
      data.awaiting_office_receipt ? 1 : 0,
    ]
  );
  return res.insertId;
}

async function listGuestAlertsNeedingReceipt() {
  const [rows] = await pool.execute(
    `SELECT ba.id, ba.belonging_id, ba.finder_name, ba.finder_contact, ba.found_location,
            ba.message, ba.created_at, b.tag_code, b.title AS item_title
       FROM belonging_alerts ba
       JOIN belongings b ON b.id = ba.belonging_id
      WHERE ba.sender_user_id IS NULL
        AND ba.awaiting_office_receipt = 1
        AND ba.office_received_at IS NULL
      ORDER BY ba.created_at ASC`
  );
  return rows;
}

async function findGuestAlertNeedingReceipt(alertId) {
  const [rows] = await pool.execute(
    `SELECT ba.id, b.tag_code
       FROM belonging_alerts ba
       JOIN belongings b ON b.id = ba.belonging_id
      WHERE ba.id = ? AND ba.sender_user_id IS NULL
        AND ba.awaiting_office_receipt = 1 AND ba.office_received_at IS NULL`,
    [alertId]
  );
  return rows[0] || null;
}

async function confirmGuestAlertReceipt(alertId, location, staffId, proofType, proofReference) {
  const holdingLocation = officeReceipt.labelFor(location);
  if (!holdingLocation) throw new Error('Invalid office receipt location');

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.execute(
      `SELECT b.id, b.user_id, b.tag_code, b.title, b.linked_report_id
         FROM belonging_alerts ba
         JOIN belongings b ON b.id = ba.belonging_id
        WHERE ba.id = ? AND ba.sender_user_id IS NULL
          AND ba.awaiting_office_receipt = 1 AND ba.office_received_at IS NULL
        FOR UPDATE`,
      [alertId]
    );
    if (!rows.length) {
      await connection.rollback();
      return null;
    }
    const proofResult = receiptProof.validate(proofType, proofReference, rows[0].tag_code);
    if (!proofResult.ok) {
      await connection.rollback();
      return { proofError: proofResult.error };
    }

    await connection.execute(
      `UPDATE belonging_alerts
          SET awaiting_office_receipt = 0,
              office_received_location = ?,
              office_received_by = ?,
              office_received_at = NOW(),
              office_received_proof_type = ?,
              office_received_proof_ref = ?
        WHERE belonging_id = ? AND sender_user_id IS NULL
          AND awaiting_office_receipt = 1 AND office_received_at IS NULL`,
      [location, staffId, proofType, proofResult.value, rows[0].id]
    );
    await connection.commit();
    return {
      ...rows[0],
      holding_location: holdingLocation,
      office_received_proof_type: proofType,
      office_received_proof_ref: proofResult.value,
    };
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function listAlerts(belongingId) {
  const [rows] = await pool.execute(
    `SELECT ba.*, u.full_name AS sender_full_name
       FROM belonging_alerts ba
       LEFT JOIN users u ON u.id = ba.sender_user_id
      WHERE ba.belonging_id = ? AND ba.awaiting_office_receipt = 0
      ORDER BY ba.created_at DESC`,
    [belongingId]
  );
  return rows;
}

async function markAlertsRead(belongingId) {
  await pool.execute(
    `UPDATE belonging_alerts
        SET is_read = 1
      WHERE belonging_id = ? AND is_read = 0 AND awaiting_office_receipt = 0`,
    [belongingId]
  );
}

async function countRecentAlertsByIp(ipHash, since) {
  if (!ipHash) return 0;
  const [rows] = await pool.execute(
    `SELECT COUNT(*) AS n
       FROM belonging_alerts
      WHERE sender_ip_hash = ? AND created_at >= ?`,
    [ipHash, since]
  );
  return Number(rows[0] ? rows[0].n : 0);
}

module.exports = {
  findByCode,
  findById,
  listByUser,
  countByUser,
  create,
  updateOwned,
  setStatus,
  linkReport,
  removeOwned,
  maskForPublic,
  createAlert,
  listGuestAlertsNeedingReceipt,
  findGuestAlertNeedingReceipt,
  confirmGuestAlertReceipt,
  listAlerts,
  markAlertsRead,
  countRecentAlertsByIp,
};