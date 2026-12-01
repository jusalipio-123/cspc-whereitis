// routes/admin.js
// Rule: every POST redirects with 303 and shows a flash. Every GET is safe and
// idempotent. Client-side required attributes are convenience only - anyone
// can send this request with curl and skip the form entirely, so we always
// validate on the server.
//
// All routes here are now gated by real database-backed role checks from
// middleware/roles.js — a signed-in student cannot reach staff or admin
// actions. app.js mounts this router at '/admin' (exactly once) and the
// guest-review router at '/admin/moderation'.

const express = require('express');
const phTime = require('./../lib/time');
const router = express.Router();
const reportModel = require('../models/reportModel');
const claimModel = require('../models/claimModel');
const statsModel = require('../models/statsModel');
const categoryModel = require('../models/categoryModel');
const locationModel = require('../models/locationModel');
const noteModel = require('../models/noteModel');
const belongingModel = require('../models/belongingModel');
const guestClaimRequestModel = require('../models/guestClaimRequestModel');
const guestRecoveryModel = require('../models/guestRecoveryModel');
const { pool } = require('../db');
const status = require('../lib/status');
const officeReceipt = require('../lib/officeReceipt');
const receiptProof = require('../lib/receiptProof');
const validate = require('../middleware/validate');
const { requireStaff, requireAdmin } = require('../middleware/roles');
const notificationModel = require('../models/notificationModel');
const adminModel = require('../models/adminModel');

// ---------------------------------------------------------------------
// Staff queue (guest claims + QR handoffs + aging found items + note counts)
// ---------------------------------------------------------------------
async function staffQueueHandler(req, res, next) {
  try {
    const [pendingClaims, pendingGuestClaims, pendingGuestQrAlerts, pendingLostRecoveries, aging, adminBadges] = await Promise.all([
      claimModel.listPending(),
      guestClaimRequestModel.listPending(),
      belongingModel.listGuestAlertsNeedingReceipt(),
      guestRecoveryModel.listPending(),
      reportModel.itemsAgingOver(60),
      adminModel.badges(),
    ]);

    // noteCounts[reportId] = number of internal notes on that report.
    const reportIds = new Set([
      ...pendingClaims.map((c) => c.report_id),
      ...aging.map((r) => r.id),
    ]);
    const noteCounts = {};
    await Promise.all(
      [...reportIds].map(async (id) => {
        noteCounts[id] = await noteModel.countByReport(id);
      })
    );

    res.render('admin/staff', {
      title: 'Staff queue',
      pendingClaims,
      pendingGuestClaims,
      pendingGuestQrAlerts,
      pendingLostRecoveries,
      adminBadges,
      officeReceiptLocations: officeReceipt.LOCATIONS,
      receiptProofTypes: receiptProof.TYPES,
      aging,
      noteCounts,
    });
  } catch (err) {
    next(err);
  }
}

// GET /staff (under the /admin mount this is /admin/staff)
router.get('/staff', requireStaff, staffQueueHandler);

router.post('/staff/guest-claims/:id/confirm', requireStaff, async (req, res, next) => {
  const requestId = Number(req.params.id);
  if (!Number.isSafeInteger(requestId) || requestId < 1) {
    return res.status(404).render('errors/404', { title: 'Not found' });
  }

  const checks = ['identity_verified', 'ownership_verified', 'handover_complete'];
  if (checks.some((field) => req.body[field] !== '1')) {
    return res.redirect(
      303,
      '/admin/staff?flash=err:' +
        encodeURIComponent('Confirm identity, ownership, and the physical handover before closing the report.')
    );
  }

  try {
    const result = await guestClaimRequestModel.confirmHandover(requestId, req.identity.userId);

    await notificationModel.create({
      user_id: result.report_owner_id,
      type: 'status_changed',
      report_id: result.report_id,
      body: `Staff verified an in-person claim on ${result.reference_no} and handed the item to ${result.claimant_name}.`,
      link: '/reports/' + result.reference_no,
    });

    for (const claim of result.rejected_claimants) {
      await notificationModel.create({
        user_id: claim.user_id,
        type: 'claim_decided',
        report_id: result.report_id,
        body: `Your claim on ${result.reference_no} was not approved because staff verified an in-person handover.`,
        link: '/claims/' + claim.claim_id,
      });
    }

    return res.redirect(
      303,
      '/admin/staff?flash=yay:' +
        encodeURIComponent('Identity and ownership verified; handover recorded and report closed.')
    );
  } catch (err) {
    const expectedErrors = [
      'In-person claim request not found.',
      'This report is already closed or is no longer available.',
      'This in-person claim request was already reviewed.',
    ];
    if (expectedErrors.includes(err.message)) {
      return res.redirect(303, '/admin/staff?flash=err:' + encodeURIComponent(err.message));
    }
    return next(err);
  }
});

router.post('/staff/guest-claims/:id/reject', requireStaff, async (req, res, next) => {
  const requestId = Number(req.params.id);
  if (!Number.isSafeInteger(requestId) || requestId < 1) {
    return res.status(404).render('errors/404', { title: 'Not found' });
  }

  const noteResult = validate.compose(
    validate.required('Reason'),
    validate.minLen(5, 'Reason'),
    validate.maxLen(255, 'Reason')
  )(req.body.note);
  if (!noteResult.ok) {
    return res.redirect(303, '/admin/staff?flash=err:' + encodeURIComponent(noteResult.error));
  }

  try {
    const rejected = await guestClaimRequestModel.reject(requestId, req.identity.userId, noteResult.value);
    const message = rejected
      ? 'In-person claim request rejected.'
      : 'That request was already reviewed or is no longer available.';
    return res.redirect(303, '/admin/staff?flash=ok:' + encodeURIComponent(message));
  } catch (err) {
    return next(err);
  }
});

router.post('/staff/lost-recoveries/:id/receive', requireStaff, async (req, res, next) => {
  const recoveryId = Number(req.params.id);
  if (!Number.isSafeInteger(recoveryId) || recoveryId < 1) {
    return res.status(404).render('errors/404', { title: 'Not found' });
  }
  if (req.body.physical_item_received !== '1' || req.body.item_matches_report !== '1') {
    return res.redirect(
      303,
      '/admin/staff?flash=err:' +
        encodeURIComponent('Confirm that you physically received the item and matched it to the report.')
    );
  }

  const locationResult = validate.oneOf(Object.keys(officeReceipt.LOCATIONS), 'Receipt location')(req.body.received_location);
  if (!locationResult.ok) {
    return res.redirect(303, '/admin/staff?flash=err:' + encodeURIComponent(locationResult.error));
  }
  const proofTypeResult = validate.oneOf(Object.keys(receiptProof.TYPES), 'Proof type')(req.body.proof_type);
  const proofReferenceResult = validate.compose(
    validate.required('QR code or paper receipt number'),
    validate.maxLen(120, 'QR code or paper receipt number')
  )(req.body.proof_reference);
  if (!proofTypeResult.ok || !proofReferenceResult.ok) {
    return res.redirect(
      303,
      '/admin/staff?flash=err:' +
        encodeURIComponent(!proofTypeResult.ok ? proofTypeResult.error : proofReferenceResult.error)
    );
  }

  try {
    const received = await guestRecoveryModel.confirmReceipt(
      recoveryId,
      req.identity.userId,
      locationResult.value,
      proofTypeResult.value,
      proofReferenceResult.value
    );
    if (received && received.proofError) {
      return res.redirect(303, '/admin/staff?flash=err:' + encodeURIComponent(received.proofError));
    }
    if (!received) {
      return res.redirect(
        303,
        '/admin/staff?flash=info:' + encodeURIComponent('That hand-in was already reviewed or is no longer available.')
      );
    }

    const ownerNotificationId = await notificationModel.create({
      user_id: received.report_owner_id,
      type: 'guest_recovery',
      report_id: received.report_id,
      body: `Staff received your lost item "${received.title}" (${received.reference_no}) at ${received.holding_location}. Sign in to arrange pickup.`,
      link: '/reports/' + received.reference_no,
    });
    const resultMessage = ownerNotificationId
      ? 'Item received and matched. The report owner has been privately notified.'
      : 'Item received and matched, but the owner notification could not be created. Please notify the owner directly.';
    return res.redirect(
      303, '/admin/staff?flash=' + (ownerNotificationId ? 'yay:' : 'err:') + encodeURIComponent(resultMessage)
    );
  } catch (err) {
    if (['Invalid office receipt location.', 'This lost report is no longer available for a hand-in.'].includes(err.message)) {
      return res.redirect(303, '/admin/staff?flash=err:' + encodeURIComponent(err.message));
    }
    return next(err);
  }
});

router.post('/staff/lost-recoveries/:id/reject', requireStaff, async (req, res, next) => {
  const recoveryId = Number(req.params.id);
  if (!Number.isSafeInteger(recoveryId) || recoveryId < 1) {
    return res.status(404).render('errors/404', { title: 'Not found' });
  }
  const noteResult = validate.compose(
    validate.required('Reason'),
    validate.minLen(5, 'Reason'),
    validate.maxLen(255, 'Reason')
  )(req.body.note);
  if (!noteResult.ok) {
    return res.redirect(303, '/admin/staff?flash=err:' + encodeURIComponent(noteResult.error));
  }
  try {
    const rejected = await guestRecoveryModel.reject(recoveryId, req.identity.userId, noteResult.value);
    const message = rejected
      ? 'Guest hand-in rejected.'
      : 'That hand-in was already reviewed or is no longer available.';
    return res.redirect(303, '/admin/staff?flash=ok:' + encodeURIComponent(message));
  } catch (err) {
    return next(err);
  }
});

router.post('/staff/qr-alerts/:id/received', requireStaff, async (req, res, next) => {
  try {
    const alertId = Number(req.params.id);
    if (!Number.isSafeInteger(alertId) || alertId < 1) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const locationResult = validate.oneOf(
      Object.keys(officeReceipt.LOCATIONS),
      'Receipt location'
    )(req.body.received_location);
    if (!locationResult.ok) {
      return res.status(422).render('errors/422', {
        title: 'Not allowed',
        message: locationResult.error,
      });
    }

    const proofTypeResult = validate.oneOf(
      Object.keys(receiptProof.TYPES),
      'Proof type'
    )(req.body.proof_type);
    const proofReferenceResult = validate.compose(
      validate.required('QR code or paper receipt number'),
      validate.maxLen(120, 'QR code or paper receipt number')
    )(req.body.proof_reference);
    if (!proofTypeResult.ok || !proofReferenceResult.ok) {
      return res.status(422).render('errors/422', {
        title: 'Proof required',
        message: !proofTypeResult.ok ? proofTypeResult.error : proofReferenceResult.error,
      });
    }

    const pendingAlert = await belongingModel.findGuestAlertNeedingReceipt(alertId);
    if (!pendingAlert) {
      return res.redirect(
        303,
        '/admin/staff?flash=info:' +
          encodeURIComponent('That QR handoff was already confirmed or is no longer available.')
      );
    }
    const proofResult = receiptProof.validate(
      proofTypeResult.value,
      proofReferenceResult.value,
      pendingAlert.tag_code
    );
    if (!proofResult.ok) {
      return res.redirect(303, '/admin/staff?flash=err:' + encodeURIComponent(proofResult.error));
    }

    const received = await belongingModel.confirmGuestAlertReceipt(
      alertId,
      locationResult.value,
      req.identity.userId,
      proofTypeResult.value,
      proofResult.value
    );
    if (received && received.proofError) {
      return res.redirect(
        303,
        '/admin/staff?flash=err:' + encodeURIComponent(received.proofError)
      );
    }
    if (!received) {
      return res.redirect(
        303,
        '/admin/staff?flash=info:' +
          encodeURIComponent('That QR handoff was already confirmed or is no longer available.')
      );
    }

    await notificationModel.create({
      user_id: received.user_id,
      type: 'belonging_found',
      report_id: received.linked_report_id || null,
      body: `A guest turned in your tagged item "${received.title}" (${received.tag_code}) at ${received.holding_location}.`,
      link: '/belongings/' + received.tag_code + '#alerts',
    });

    return res.redirect(
      303,
      '/admin/staff?flash=yay:' +
        encodeURIComponent('Receipt confirmed. The item owner was privately notified.')
    );
  } catch (err) {
    next(err);
  }
});

// ---------------------------------------------------------------------
// POST status change
// ---------------------------------------------------------------------
router.post(
  ['/staff/reports/:reference/status', '/reports/:reference/status'],
  requireStaff,
  async (req, res, next) => {
    try {
      const toStatusResult = validate.oneOf(
        ['open', 'matched', 'claimed', 'returned', 'archived'],
        'Status'
      )(req.body.to_status);

      if (!toStatusResult.ok) {
        return res.status(422).render('errors/422', {
          title: 'Not allowed',
          message: toStatusResult.error,
        });
      }
      const toStatus = toStatusResult.value;

      const noteResult = validate.optional(validate.maxLen(255, 'Note'))(req.body.note);
      const note = noteResult.value || null;

      const report = await reportModel.findByReference(req.params.reference);
      if (!report) {
        return res.status(404).render('errors/404', { title: 'Not found' });
      }

      // A guest report must be approved before its item can move through the
      // normal life cycle.
      if (report.moderation_status !== 'approved') {
        return res.status(422).render('errors/422', {
          title: 'Not allowed',
          message: 'Review this guest report first (approve or reject it) before changing its status.',
        });
      }

      if (!status.canTransition(report.status, toStatus)) {
        return res.status(422).render('errors/422', {
          title: 'Not allowed',
          message: 'That status change is not allowed from ' + report.status + '.',
        });
      }

      if (toStatus === 'returned') {
        const returnedToResult = validate.compose(
          validate.required('Returned to'),
          validate.minLen(2, 'Returned to'),
          validate.maxLen(120, 'Returned to')
        )(req.body.returned_to);

        if (!returnedToResult.ok) {
          return res.status(422).render('errors/422', {
            title: 'Not allowed',
            message: returnedToResult.error,
          });
        }

        await reportModel.markReturned(report.id, returnedToResult.value, req.identity.userId);
      } else if (toStatus === 'archived') {
        const reasonResult = validate.compose(
          validate.required('Archive reason'),
          validate.minLen(5, 'Archive reason'),
          validate.maxLen(255, 'Archive reason')
        )(req.body.archived_reason);

        if (!reasonResult.ok) {
          return res.status(422).render('errors/422', {
            title: 'Not allowed',
            message: reasonResult.error,
          });
        }

        await reportModel.archive(report.id, reasonResult.value, req.identity.userId);
      } else {
        try {
          await reportModel.setStatus(report.id, toStatus, req.identity.userId, note);
        } catch (err) {
          return res.status(422).render('errors/422', {
            title: 'Not allowed',
            message: err.message,
          });
        }
      }

      await notificationModel.create({
        user_id: report.user_id,
        type: 'status_changed',
        report_id: report.id,
        body: report.reference_no + ' is now ' + toStatus,
        link: '/reports/' + report.reference_no,
      });

      res.redirect(303, '/reports/' + report.reference_no + (toStatus === 'returned'
        ? '?flash=yay:Marked%20as%20returned.%20Item%20reunited%20with%20its%20owner.'
        : '?flash=ok:Status%20updated'));
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------
// POST staff-only internal note
// ---------------------------------------------------------------------
router.post(
  ['/staff/reports/:reference/notes', '/reports/:reference/notes'],
  requireStaff,
  async (req, res, next) => {
    try {
      const report = await reportModel.findByReference(req.params.reference);
      if (!report) {
        return res.status(404).render('errors/404', { title: 'Not found' });
      }

      const bodyResult = validate.compose(
        validate.required('Note'),
        validate.minLen(3, 'Note'),
        validate.maxLen(500, 'Note')
      )(req.body.body);

      if (!bodyResult.ok) {
        return res.redirect(
          303,
          '/reports/' + report.reference_no + '?flash=err:' + encodeURIComponent(bodyResult.error) + '#staff-notes'
        );
      }

      await noteModel.create({
        report_id: report.id,
        author_user_id: req.identity.userId,
        body: bodyResult.value,
      });

      res.redirect(303, '/reports/' + report.reference_no + '?flash=ok:Note%20added#staff-notes');
    } catch (err) {
      next(err);
    }
  }
);

// ---------------------------------------------------------------------
// GET / : admin dashboard at /admin, staff queue at /staff
// ---------------------------------------------------------------------
async function dashboardHandler(req, res, next) {
  try {
    const [
      monthlyCounts,
      categoryDistribution,
      topLocations,
      returnedThisMonth,
      agingOver60,
      heldFound,
      statusCounts,
      sourceBreakdown,
      stats,
      recentReports,
      recentComments,
      adminBadges,
    ] = await Promise.all([
      statsModel.monthlyCounts(12),
      statsModel.categoryDistribution(),
      statsModel.topLocations(10),
      statsModel.returnedThisMonth(),
      statsModel.agingOver(60),
      statsModel.foundHeld(),
      reportModel.countByStatus(),
      statsModel.sourceBreakdown(),
      adminModel.counts(),
      reportModel.listForAdmin({ perPage: 8 }).then((r) => r.rows),
      adminModel.listComments({ perPage: 6 }).then((r) => r.rows),
      adminModel.badges(),
    ]);

    res.render('admin/dashboard', {
      title: 'Admin dashboard',
      monthlyCounts,
      categoryDistribution,
      topLocations,
      returnedThisMonth,
      agingOver60,
      heldFound,
      statusCounts,
      sourceBreakdown,
      stats,
      recentReports,
      recentComments,
      adminBadges,
    });
  } catch (err) {
    next(err);
  }
}

// At /admin the root is the admin dashboard; if this router is ever
// mounted at /staff again, the same path serves the staff queue instead.
function requireRootRole(req, res, next) {
  return req.baseUrl === '/staff' ? requireStaff(req, res, next) : requireAdmin(req, res, next);
}

router.get('/', requireRootRole, (req, res, next) => {
  if (req.baseUrl === '/staff') {
    return staffQueueHandler(req, res, next);
  }
  return dashboardHandler(req, res, next);
});

// GET /admin/export.csv
   // Streams a CSV export of the current month's reports. For this volume
   // we buffer the full response in memory; for >10k rows we would switch
   // to a streaming writer.
router.get('/export.csv', requireAdmin, async (req, res, next) => {
  try {
    // No streaming needed for this volume; if the dataset grows past
    // about 10k rows, switch to a streaming CSV writer.
    const [rows] = await pool.execute(
      `SELECT r.reference_no, r.kind,
              CASE WHEN c.is_other = 1 AND r.category_other IS NOT NULL AND r.category_other <> ''
                   THEN CONCAT('Other: ', r.category_other) ELSE c.name END AS category,
              CASE WHEN l.is_other = 1 AND r.location_other IS NOT NULL AND r.location_other <> ''
                   THEN CONCAT('Other: ', r.location_other) ELSE l.name END AS location,
              r.title, r.status, r.occurred_on, r.created_at
         FROM reports r
         JOIN categories c ON c.id = r.category_id
         JOIN locations l ON l.id = r.location_id
        WHERE YEAR(r.created_at) = YEAR(NOW()) AND MONTH(r.created_at) = MONTH(NOW())
        ORDER BY r.created_at ASC`
    );

    const escapeCsv = (value) => {
      const str = String(value === null || value === undefined ? '' : value);
      if (/[",\n]/.test(str)) {
        return '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    };

    const header = 'reference_no,kind,category,location,title,status,occurred_on,created_at';
    const lines = rows.map((row) =>
      [
        row.reference_no,
        row.kind,
        row.category,
        row.location,
        row.title,
        row.status,
        phTime.isoDate(row.occurred_on),
        phTime.isoDateTime(row.created_at),
      ]
        .map(escapeCsv)
        .join(',')
    );
    const csvString = [header].concat(lines).join('\n');

    const yyyyMm = phTime.todayISO().slice(0, 7);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="whereitis-' + yyyyMm + '.csv"');
    res.send(csvString);
  } catch (err) {
    next(err);
  }
});

// GET /admin/bulk
router.get('/bulk', requireAdmin, async (req, res, next) => {
  try {
    const { rows } = await reportModel.list({ page: 1, perPage: 100 });

    res.render('admin/bulk', {
      title: 'Bulk update',
      reports: rows,
    });
  } catch (err) {
    next(err);
  }
});

// POST /admin/bulk
router.post('/bulk', requireAdmin, async (req, res, next) => {
  let conn;
  try {
    let referenceNos = req.body.report_ids;
    if (!referenceNos) referenceNos = [];
    if (!Array.isArray(referenceNos)) referenceNos = [referenceNos];

    if (referenceNos.length === 0) {
      return res.status(422).render('errors/422', {
        title: 'Not allowed',
        message: 'Select at least one report to update.',
      });
    }

    const toStatusResult = validate.oneOf(
      ['open', 'matched', 'claimed', 'returned', 'archived'],
      'Status'
    )(req.body.to_status);

    if (!toStatusResult.ok) {
      return res.status(422).render('errors/422', {
        title: 'Not allowed',
        message: toStatusResult.error,
      });
    }
    const toStatus = toStatusResult.value;
    const note = validate.optional(validate.maxLen(255, 'Note'))(req.body.note).value || null;

    // The connection is acquired inside the try block so a failure to get
    // one is handled by the catch below instead of escaping the handler.
    conn = await pool.getConnection();

    // Bulk update is all-or-nothing: if ANY report in the batch cannot
    // legally make this transition, the whole batch rolls back. A partial
    // update would leave the staff queue in an inconsistent state.
    await conn.beginTransaction();

    let updatedCount = 0;

    for (const referenceNo of referenceNos) {
      const [reportRows] = await conn.execute(
        'SELECT id, status FROM reports WHERE reference_no = ? FOR UPDATE',
        [referenceNo]
      );

      if (reportRows.length === 0) {
        await conn.rollback();
        return res.status(422).render('errors/422', {
          title: 'Not allowed',
          message: 'Batch aborted - ' + referenceNo + ' was not found.',
        });
      }

      const currentStatus = reportRows[0].status;

      if (!status.canTransition(currentStatus, toStatus)) {
        await conn.rollback();
        return res.status(422).render('errors/422', {
          title: 'Not allowed',
          message: 'Batch aborted - ' + referenceNo + ' cannot move from ' + currentStatus + ' to ' + toStatus + '.',
        });
      }

      await conn.execute('UPDATE reports SET status = ? WHERE id = ?', [toStatus, reportRows[0].id]);
      await conn.execute(
        'INSERT INTO report_status_history (report_id, from_status, to_status, changed_by, note) VALUES (?, ?, ?, ?, ?)',
        [reportRows[0].id, currentStatus, toStatus, req.identity.userId, note]
      );

      updatedCount += 1;
    }

    await conn.commit();

    res.redirect(303, '/admin?flash=ok:Updated%20' + updatedCount + '%20reports');
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (rollbackErr) {
        // Nothing more to do; the original error is what matters.
      }
    }
    next(err);
  } finally {
    if (conn) conn.release();
  }
});

function validateCategoryInput(body) {
  body = body || {};
  const errors = {};
  const name = validate.compose(
    validate.required('Name'),
    validate.minLen(2, 'Name'),
    validate.maxLen(60, 'Name')
  )(body.name);
  if (!name.ok) errors.name = name.error;

  const slug = validate.compose(
    validate.required('Slug'),
    validate.minLen(2, 'Slug'),
    validate.maxLen(60, 'Slug')
  )(body.slug);
  if (!slug.ok) {
    errors.slug = slug.error;
  } else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug.value)) {
    errors.slug = 'Slug must be lowercase letters, numbers, and hyphens only.';
  }

  const iconKey = validate.optional(validate.maxLen(40, 'Icon key'))(body.icon_key);
  if (!iconKey.ok) errors.icon_key = iconKey.error;

  const sortOrder = validate.isInt({ min: 0, max: 999 }, 'Sort order')(body.sort_order || 0);
  if (!sortOrder.ok) errors.sort_order = sortOrder.error;

  return {
    errors,
    data: Object.keys(errors).length ? null : {
      name: name.value,
      slug: slug.value,
      icon_key: iconKey.value || null,
      sort_order: sortOrder.value,
    },
  };
}

function validateLocationInput(body) {
  body = body || {};
  const errors = {};
  const name = validate.compose(
    validate.required('Name'),
    validate.minLen(2, 'Name'),
    validate.maxLen(120, 'Name')
  )(body.name);
  if (!name.ok) errors.name = name.error;

  const zone = validate.optional(validate.maxLen(60, 'Zone'))(body.zone);
  if (!zone.ok) errors.zone = zone.error;

  return {
    errors,
    data: Object.keys(errors).length ? null : { name: name.value, zone: zone.value || null },
  };
}

async function renderCategories(res, statusCode, values = {}, errors = {}) {
  const [categories, usage] = await Promise.all([
    categoryModel.list(),
    categoryModel.usage(),
  ]);
  return res.status(statusCode).render('admin/categories', {
    title: 'Manage categories',
    categories,
    usage,
    values,
    errors,
  });
}

// GET /admin/categories
router.get('/categories', requireAdmin, async (req, res, next) => {
  try {
    await renderCategories(res, 200);
  } catch (err) {
    next(err);
  }
});

// POST /admin/categories
router.post('/categories', requireAdmin, async (req, res, next) => {
  try {
    const { errors, data } = validateCategoryInput(req.body);
    if (Object.keys(errors).length) {
      return await renderCategories(res, 422, req.body, errors);
    }

    try {
      await categoryModel.create(data);
    } catch (err) {
      if (err.errno === 1062) {
        return await renderCategories(res, 422, req.body, {
          form: 'That category name or slug is already in use.',
        });
      }
      throw err;
    }

    res.redirect(303, '/admin/categories?flash=ok:Category%20added');
  } catch (err) {
    next(err);
  }
});

// GET /admin/categories/:id/edit
router.get('/categories/:id/edit', requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const category = Number.isSafeInteger(id) && id > 0 ? await categoryModel.findById(id) : null;
    if (!category || category.is_other) {
      return res.redirect(303, '/admin/categories?flash=err:' + encodeURIComponent('That category cannot be edited.'));
    }

    res.render('admin/categoryEdit', {
      title: 'Edit category',
      category,
      values: {
        name: category.name,
        slug: category.slug,
        icon_key: category.icon_key || '',
        sort_order: category.sort_order,
      },
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /admin/categories/:id/edit
router.post('/categories/:id/edit', requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const category = Number.isSafeInteger(id) && id > 0 ? await categoryModel.findById(id) : null;
    if (!category || category.is_other) {
      return res.redirect(303, '/admin/categories?flash=err:' + encodeURIComponent('That category cannot be edited.'));
    }

    const { errors, data } = validateCategoryInput(req.body);
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/categoryEdit', {
        title: 'Edit category',
        category,
        values: req.body,
        errors,
      });
    }

    try {
      const updated = await categoryModel.update(id, data);
      if (!updated) {
        const current = await categoryModel.findById(id);
        if (!current || current.is_other) {
          return res.redirect(303, '/admin/categories?flash=err:' + encodeURIComponent('That category can no longer be edited.'));
        }
      }
    } catch (err) {
      if (err.errno === 1062) {
        return res.status(422).render('admin/categoryEdit', {
          title: 'Edit category',
          category,
          values: req.body,
          errors: { form: 'That category name or slug is already in use.' },
        });
      }
      throw err;
    }

    res.redirect(303, '/admin/categories?flash=ok:Category%20updated');
  } catch (err) {
    next(err);
  }
});

// POST /admin/categories/:id/delete
router.post('/categories/:id/delete', requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const result = Number.isSafeInteger(id) && id > 0
      ? await categoryModel.remove(id)
      : { ok: false, reason: 'That category no longer exists.' };
    const message = result.ok ? result.name + ' was deleted.' : result.reason;
    res.redirect(303, '/admin/categories?flash=' + (result.ok ? 'ok' : 'err') + ':' + encodeURIComponent(message));
  } catch (err) {
    next(err);
  }
});

// GET /admin/locations
router.get('/locations', requireAdmin, async (req, res, next) => {
  try {
    const [locations, usage] = await Promise.all([locationModel.list(), locationModel.usage()]);
    // After "Add location" we come back here with ?new=<id> so the page can offer the next step: pin it on the map.
    const newId = Number.parseInt(req.query.new, 10);
    const newLocation = Number.isInteger(newId) ? locations.find((l) => l.id === newId && !l.is_other) || null : null;
    res.render('admin/locations', {
      title: 'Manage locations',
      locations,
      usage,
      newLocation,
      values: {},
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// GET /admin/locations/:id/edit
router.get('/locations/:id/edit', requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const location = Number.isSafeInteger(id) && id > 0 ? await locationModel.findById(id) : null;
    if (!location || location.is_other) {
      return res.redirect(303, '/admin/locations?flash=err:' + encodeURIComponent('That location cannot be edited.'));
    }

    res.render('admin/locationEdit', {
      title: 'Edit location',
      location,
      values: { name: location.name, zone: location.zone || '' },
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /admin/locations
router.post('/locations', requireAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const { errors, data } = validateLocationInput(body);
    const isPublic = body.is_public === 'on' || body.is_public === 'true' || body.is_public === '1';

    if (Object.keys(errors).length > 0) {
      const locations = await locationModel.list();
      return res.status(422).render('admin/locations', {
        title: 'Manage locations',
        locations,
        usage: await locationModel.usage(),
        values: body,
        errors,
      });
    }

    let created = null;
    try {
      created = await locationModel.create({
        ...data,
        is_public: isPublic,
      });
    } catch (err) {
      if (err.errno === 1062) {
        const locations = await locationModel.list();
        return res.status(422).render('admin/locations', {
          title: 'Manage locations',
          locations,
          usage: await locationModel.usage(),
          values: body,
          errors: { name: 'That location name is already in use.' },
        });
      }
      throw err;
    }

    res.redirect(303, '/admin/locations?flash=ok:Location%20added' + (created && created.id ? '&new=' + created.id : ''));
  } catch (err) {
    next(err);
  }
});

// POST /admin/locations/:id/edit
router.post('/locations/:id/edit', requireAdmin, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const location = Number.isSafeInteger(id) && id > 0 ? await locationModel.findById(id) : null;
    if (!location || location.is_other) {
      return res.redirect(303, '/admin/locations?flash=err:' + encodeURIComponent('That location cannot be edited.'));
    }

    const { errors, data } = validateLocationInput(req.body);
    if (Object.keys(errors).length) {
      return res.status(422).render('admin/locationEdit', {
        title: 'Edit location',
        location,
        values: req.body,
        errors,
      });
    }

    try {
      const updated = await locationModel.update(id, {
        ...data,
        is_public: !!location.is_public,
      });
      if (!updated) {
        const current = await locationModel.findById(id);
        if (!current || current.is_other) {
          return res.redirect(303, '/admin/locations?flash=err:' + encodeURIComponent('That location no longer exists.'));
        }
      }
    } catch (err) {
      if (err.errno === 1062) {
        return res.status(422).render('admin/locationEdit', {
          title: 'Edit location',
          location,
          values: req.body,
          errors: { name: 'That location name is already in use.' },
        });
      }
      throw err;
    }

    res.redirect(303, '/admin/locations?flash=ok:Location%20updated');
  } catch (err) {
    next(err);
  }
});

// POST /admin/locations/:id/visibility   (is_public = 1 | 0)
router.post('/locations/:id/visibility', requireAdmin, async (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    const makePublic = req.body.is_public === '1' || req.body.is_public === 'true';
    const loc = Number.isInteger(id) ? await locationModel.findById(id) : null;
    if (!loc || loc.is_other) {
      return res.redirect(303, '/admin/locations?flash=err:' + encodeURIComponent('That location cannot be changed.'));
    }
    await locationModel.setVisibility(id, makePublic);
    const msg = makePublic
      ? loc.name + ' is now public.' + (loc.lat === null || loc.lat === undefined ? ' Place it on the campus map to show it on Nexus.' : '')
      : loc.name + ' is now staff-only.';
    res.redirect(303, '/admin/locations?flash=ok:' + encodeURIComponent(msg));
  } catch (err) {
    next(err);
  }
});

// POST /admin/locations/:id/delete
router.post('/locations/:id/delete', requireAdmin, async (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    const result = Number.isInteger(id) ? await locationModel.remove(id) : { ok: false, reason: 'That location no longer exists.' };
    if (result.ok) console.log('[admin] deleted location ' + id + ' (' + result.name + ')');
    const msg = result.ok ? result.name + ' was deleted.' : result.reason;
    res.redirect(303, '/admin/locations?flash=' + (result.ok ? 'ok' : 'err') + ':' + encodeURIComponent(msg));
  } catch (err) {
    next(err);
  }
});

module.exports = router;