// routes/qr.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Public & owner QR endpoints:
//   GET  /qr/scan              In-app QR code scanner page
//   GET  /qr/:code/image.svg   Real scannable SVG QR code
//   GET  /qr/:code/sticker     Standalone Digital QR Code Sticker view
//   GET  /qr/:code/print       Clean print-ready sticker sheet
//   GET  /qr/:code             Scan landing page (Belonging or Report)
//   POST /qr/:code/message     Signed-in finder messages the owner (opens a chat)
// -----------------------------------------------------------------------

const express = require('express');
const router = express.Router();
const belongingModel = require('../models/belongingModel');
const reportModel = require('../models/reportModel');
const userModel = require('../models/userModel');
const notificationModel = require('../models/notificationModel');
const validate = require('../middleware/validate');
const messageModel = require('../models/messageModel');
const { requireIdentity } = require('../middleware/identity');
const qr = require('../lib/qr');

const MAX_MESSAGES_PER_HOUR = 20; // same send limit as the chat itself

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

// GET /qr/scan — Public camera / upload / manual scanner for guest finders.
router.get('/scan', (req, res) => {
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

    // Tagged items can only be scanned by signed-in people: guests are sent to sign in
    // and come straight back to this tag afterwards.
    if (!req.identity) {
      return res.redirect(303, '/sign-in?next=' + encodeURIComponent(req.originalUrl));
    }

    const publicItem = belongingModel.maskForPublic(target.belonging);
    res.render('qr/belongingScan', {
      title: publicItem.title + ' - QR Sticker',
      item: publicItem,
      isOwner: target.isOwner,
      values: {},
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /:code/message — a signed-in finder writes to the owner. The message opens (or continues)
// a private chat with the owner, who is notified with a link straight to it. The scan is also
// saved as an alert so it still shows in the owner's vault.
router.post('/:code/message', requireIdentity, async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    const belonging = code ? await belongingModel.findByCode(code) : null;
    if (!belonging || belonging.status === 'retired') {
      return res.status(404).render('qr/notFound', {
        title: 'QR code not found',
        code: String(req.params.code || '').toUpperCase(),
      });
    }

    const me = req.identity.userId;
    if (me === belonging.user_id) {
      return res.redirect(
        303,
        '/qr/' + encodeURIComponent(belonging.tag_code) +
          '?flash=info:' + encodeURIComponent('This is your own tagged item.')
      );
    }

    const publicItem = belongingModel.maskForPublic(belonging);
    function renderErrors(errors, status) {
      return res.status(status || 422).render('qr/belongingScan', {
        title: publicItem.title + ' - QR Sticker',
        item: publicItem,
        isOwner: false,
        values: req.body,
        errors,
      });
    }

    const errors = {};
    // 800 + the "Found at" line stays under the chat's 1000-character message limit.
    const msgRes = validate.compose(
      validate.required('Message'),
      validate.minLen(5, 'Message'),
      validate.maxLen(800, 'Message')
    )(req.body.message);
    if (!msgRes.ok) errors.message = msgRes.error;

    const locRes = validate.optional(validate.maxLen(160, 'Where you found it'))(req.body.found_location);
    if (!locRes.ok) errors.found_location = locRes.error;

    if (!Object.keys(errors).length && (await messageModel.countRecentBySender(me, 60)) >= MAX_MESSAGES_PER_HOUR) {
      errors.form = 'You have sent a lot of messages in the last hour. Please try again later.';
      return renderErrors(errors, 429);
    }
    if (Object.keys(errors).length) return renderErrors(errors);

    await belongingModel.createAlert({
      belonging_id: belonging.id,
      sender_user_id: me,
      finder_name: req.identity.fullName || null,
      found_location: locRes.value || null,
      message: msgRes.value,
      awaiting_office_receipt: false,
    });

    const convId = await messageModel.findOrCreateBelongingConversation(belonging.id, belonging.user_id, me);
    const text = msgRes.value + (locRes.value ? '\n\nFound at: ' + locRes.value : '');
    await messageModel.addMessage(convId, me, text);
    await notificationModel.create({
      user_id: belonging.user_id,
      type: 'message_received',
      report_id: belonging.linked_report_id || null,
      body: 'Someone scanned your QR sticker for "' + belonging.title + '" (' + belonging.tag_code + ') and sent you a message.',
      link: '/messages/' + convId,
    });

    return res.redirect(303, '/messages/' + convId + '?flash=ok:' +
      encodeURIComponent('Message sent! The owner has been notified.') + '#latest');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
