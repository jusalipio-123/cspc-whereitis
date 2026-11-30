// routes/qr.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Public & owner QR endpoints:
//   GET  /qr/scan              In-app QR code scanner page
//   GET  /qr/:code/image.svg   Real scannable SVG QR code
//   GET  /qr/:code/sticker     Standalone Digital QR Code Sticker view
//   GET  /qr/:code/print       Clean print-ready sticker sheet
//   GET  /qr/:code             Scan landing page (Belonging or Report)
//   POST /qr/:code/message     Finder submits an alert or guest handoff
// -----------------------------------------------------------------------

const express = require('express');
const router = express.Router();
const belongingModel = require('../models/belongingModel');
const reportModel = require('../models/reportModel');
const userModel = require('../models/userModel');
const notificationModel = require('../models/notificationModel');
const validate = require('../middleware/validate');
const antispam = require('../lib/antispam');
const qr = require('../lib/qr');
const { requireIdentity } = require('../middleware/identity');

const MAX_FINDER_ALERTS_PER_DAY = 6;

async function resolveTarget(rawCode, identity) {
  const code = qr.normalizeCode(rawCode);
  if (!code) return null;

  const belonging = await belongingModel.findByCode(code);
  if (belonging) {
    const isOwner = !!identity && identity.userId === belonging.user_id;
    if (belonging.status === 'retired' && !isOwner) return null;
    return { type: 'belonging', code: belonging.tag_code, belonging, isOwner };
  }

  // Match either exact reference (LF-2026-0001) or prefixed sticker code (CSPC-LF-2026-0001)
  let report = await reportModel.findByReference(code);
  if (!report && code.startsWith('CSPC-')) {
    report = await reportModel.findByReference(code.slice(5));
  }
  if (!report) return null;

  if (report.moderation_status && report.moderation_status !== 'approved') {
    const viewer = identity ? await userModel.findById(identity.userId) : null;
    const isStaff = viewer && (viewer.role === 'staff' || viewer.role === 'admin');
    if (!isStaff) return null;
  }

  if (!reportModel.canView(report, identity)) return null;

  return { type: 'report', code: report.reference_no, report };
}

// GET /qr/scan — Dedicated camera / upload / manual QR scanner page.
// Signed-in users only; guests are sent to /sign-in?next=/qr/scan.
// (Individual sticker pages, /qr/:code, stay public so a finder can scan a
// sticker with their phone's Camera app without an account.)
router.get('/scan', requireIdentity, (req, res) => {
  res.render('qr/scan', {
    title: 'Scan QR Code',
  });
});

// GET /qr/:code/image.svg — Crisp SVG QR code encoding the live /qr/:code URL
router.get('/:code/image.svg', async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    if (!code) return res.status(404).type('text/plain').send('Invalid QR code');

    const targetUrl = qr.qrTargetUrl(req, code);
    const svg = await qr.toSvg(targetUrl);

    res.set('Content-Type', 'image/svg+xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600');
    return res.send(svg);
  } catch (err) {
    next(err);
  }
});

// GET /qr/:code/sticker — Shareable standalone Digital QR Code Sticker view
router.get('/:code/sticker', async (req, res, next) => {
  try {
    const target = await resolveTarget(req.params.code, req.identity);
    if (!target) {
      return res.status(404).render('qr/notFound', {
        title: 'Sticker not found',
        code: String(req.params.code || '').toUpperCase(),
      });
    }

    const itemTitle = target.type === 'belonging' ? target.belonging.title : target.report.title;
    const itemKind = target.type === 'belonging' ? 'belonging' : target.report.kind;
    const backHref = target.type === 'belonging'
      ? (target.isOwner ? '/belongings/' + encodeURIComponent(target.code) : '/qr/' + encodeURIComponent(target.code))
      : '/reports/' + encodeURIComponent(target.code);

    res.render('qr/sticker', {
      title: 'QR Sticker - ' + target.code,
      code: target.code,
      itemTitle,
      itemKind,
      backHref,
      targetType: target.type,
    });
  } catch (err) {
    next(err);
  }
});

// GET /qr/:code/print — Clean printable sticker sheet
router.get('/:code/print', async (req, res, next) => {
  try {
    const target = await resolveTarget(req.params.code, req.identity);
    if (!target) {
      return res.status(404).render('qr/notFound', {
        title: 'Sticker not found',
        code: String(req.params.code || '').toUpperCase(),
      });
    }

    const itemTitle = target.type === 'belonging' ? target.belonging.title : target.report.title;
    const itemKind = target.type === 'belonging' ? 'belonging' : target.report.kind;

    res.render('qr/print', {
      title: 'Print QR Sticker - ' + target.code,
      code: target.code,
      itemTitle,
      itemKind,
      targetUrl: qr.qrTargetUrl(req, target.code),
    });
  } catch (err) {
    next(err);
  }
});

// GET /qr/:code — Landing page when a phone or scanner reads a QR sticker
router.get('/:code', async (req, res, next) => {
  try {
    const target = await resolveTarget(req.params.code, req.identity);
    if (!target) {
      return res.status(404).render('qr/notFound', {
        title: 'QR code not found',
        code: String(req.params.code || '').toUpperCase(),
      });
    }

    if (target.type === 'report') {
      return res.redirect(303, '/reports/' + encodeURIComponent(target.report.reference_no));
    }

    const publicItem = belongingModel.maskForPublic(target.belonging);
    res.render('qr/belongingScan', {
      title: publicItem.title + ' - QR Sticker',
      item: publicItem,
      isOwner: target.isOwner,
      sent: req.query.sent === '1',
      handoffPending: req.query.handoff === '1',
      formToken: antispam.issueFormToken(),
      values: {
        finder_name: req.identity ? req.identity.fullName : '',
      },
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /qr/:code/message — Signed-in finders alert immediately; guest alerts wait for receipt.
router.post('/:code/message', async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    const belonging = code ? await belongingModel.findByCode(code) : null;
    if (!belonging || belonging.status === 'retired') {
      return res.status(404).render('qr/notFound', {
        title: 'QR code not found',
        code: String(req.params.code || '').toUpperCase(),
      });
    }

    if (req.identity && req.identity.userId === belonging.user_id) {
      return res.redirect(
        303,
        '/qr/' + encodeURIComponent(belonging.tag_code) +
          '?flash=info:' + encodeURIComponent('This is your own tagged item.')
      );
    }

    const publicItem = belongingModel.maskForPublic(belonging);
    function renderErrors(errors) {
      return res.status(422).render('qr/belongingScan', {
        title: publicItem.title + ' - QR Sticker',
        item: publicItem,
        isOwner: false,
        sent: false,
        handoffPending: false,
        formToken: antispam.issueFormToken(),
        values: req.body,
        errors,
      });
    }

    const errors = {};
    const msgRes = validate.compose(
      validate.required('Message'),
      validate.minLen(5, 'Message'),
      validate.maxLen(1000, 'Message')
    )(req.body.message);
    if (!msgRes.ok) errors.message = msgRes.error;

    const locRes = req.identity
      ? validate.optional(validate.maxLen(160, 'Where you found it'))(req.body.found_location)
      : validate.compose(
          validate.required('Where you found it'),
          validate.maxLen(160, 'Where you found it')
        )(req.body.found_location);
    if (!locRes.ok) errors.found_location = locRes.error;

    const nameRes = validate.optional(validate.maxLen(120, 'Your name'))(req.body.finder_name);
    if (!nameRes.ok) errors.finder_name = nameRes.error;

    const contactRes = validate.optional(validate.maxLen(160, 'Reply contact'))(req.body.finder_contact);
    if (!contactRes.ok) errors.finder_contact = contactRes.error;

    const sourceHash = antispam.hashSource(req.ip);
    if (!req.identity) {
      if (String(req.body[antispam.HONEYPOT_FIELD] || '').trim()) {
        errors.form = 'We could not send your message. Please try again.';
      } else {
        const token = antispam.checkFormToken(req.body.form_token, 1000);
        if (!token.ok) {
          errors.form = 'Please wait a moment and submit the form again.';
        }
      }
      if (antispam.containsLink(msgRes.value) || antispam.containsLink(locRes.value)) {
        errors.message = 'Please remove web links from your message.';
      }
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      if ((await belongingModel.countRecentAlertsByIp(sourceHash, since)) >= MAX_FINDER_ALERTS_PER_DAY) {
        errors.form = 'Too many messages sent from this connection today. Please try again later or turn the item in to CSPC Security.';
      }
    }

    if (Object.keys(errors).length) {
      return renderErrors(errors);
    }

    const finderName = nameRes.value || (req.identity ? req.identity.fullName : '');
    await belongingModel.createAlert({
      belonging_id: belonging.id,
      sender_user_id: req.identity ? req.identity.userId : null,
      finder_name: finderName || null,
      finder_contact: contactRes.value || null,
      found_location: locRes.value || null,
      message: msgRes.value,
      sender_ip_hash: sourceHash,
      awaiting_office_receipt: !req.identity,
    });

    if (req.identity) {
      await notificationModel.create({
        user_id: belonging.user_id,
        type: 'belonging_found',
        report_id: belonging.linked_report_id || null,
        body: `Someone scanned your QR sticker for "${belonging.title}" (${belonging.tag_code}).`,
        link: '/belongings/' + belonging.tag_code + '#alerts',
      });

      return res.redirect(
        303,
        '/qr/' + encodeURIComponent(belonging.tag_code) +
          '?sent=1&flash=yay:' + encodeURIComponent('Message sent! The owner has been notified.')
      );
    }

    return res.redirect(
      303,
      '/qr/' + encodeURIComponent(belonging.tag_code) +
        '?sent=1&handoff=1&flash=ok:' +
        encodeURIComponent('Finder details saved. Staff will notify the owner after confirming the item was handed in.')
    );
  } catch (err) {
    next(err);
  }
});

module.exports = router;