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
const guestRecoveryModel = require('../models/guestRecoveryModel');
const validate = require('../middleware/validate');
const messageModel = require('../models/messageModel');
const { requireIdentity } = require('../middleware/identity');
const qr = require('../lib/qr');
const antispam = require('../lib/antispam');
const captcha = require('../lib/captcha');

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

router.get('/recovery/thanks', async (req, res, next) => {
  try {
    const reference = typeof req.query.ref === 'string' ? req.query.ref : '';
    const report = await reportModel.findByReference(reference);
    if (!report || report.kind !== 'lost' || report.moderation_status !== 'approved') {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }
    return res.render('qr/recoveryThanks', { title: 'Hand-in receipt', report });
  } catch (err) {
    return next(err);
  }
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
      if (req.identity && req.identity.userId === target.report.user_id) {
        return res.redirect(303, '/reports/' + encodeURIComponent(target.report.reference_no));
      }
      if (target.report.kind === 'lost' && ['open', 'matched'].includes(target.report.status)) {
        return res.render('qr/lostFound', {
          title: 'Found ' + target.report.title,
          report: target.report,
          isOwner: !!req.identity && req.identity.userId === target.report.user_id,
          formToken: antispam.issueFormToken(),
          values: {},
          errors: {},
        });
      }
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

// POST /:code/found — a public finder records where/when a lost item was found.
// Staff must verify the physical item and its matching report QR/receipt first.
router.post('/:code/found', async (req, res, next) => {
  try {
    const target = await resolveTarget(req.params.code, req.identity);
    if (!target || target.type !== 'report' || target.report.kind !== 'lost'
        || !['open', 'matched'].includes(target.report.status)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const report = target.report;
    if (req.identity && req.identity.userId === report.user_id) {
      return res.redirect(
        303,
        '/reports/' + encodeURIComponent(report.reference_no) +
          '?flash=info:' + encodeURIComponent('This is your own lost-item report.')
      );
    }

    const values = {
      found_location: String(req.body.found_location || '').trim(),
      found_on: String(req.body.found_on || '').trim(),
      finder_name: String(req.body.finder_name || '').trim(),
      contact_info: String(req.body.contact_info || '').trim(),
    };
    const errors = {};

    async function renderErrors(formError, statusCode) {
      return res.status(statusCode || 422).render('qr/lostFound', {
        title: 'Found ' + report.title,
        report,
        isOwner: false,
        formToken: antispam.issueFormToken(),
        values,
        errors: { ...errors, ...(formError ? { form: formError } : {}) },
      });
    }

    if (String(req.body[antispam.HONEYPOT_FIELD] || '').trim()) {
      return renderErrors('We could not submit your report. Please try again.');
    }
    const token = antispam.checkFormToken(req.body.form_token);
    if (!token.ok) {
      const message = token.reason === 'too-fast'
        ? 'Please take a moment to complete the form, then submit it again.'
        : 'This form has expired. Reload the page and try again.';
      return renderErrors(message);
    }

    const human = await captcha.verify(req);
    if (!human.ok) return renderErrors(human.message);

    const locationResult = validate.compose(
      validate.required('Where you found the item'),
      validate.minLen(2, 'Where you found the item'),
      validate.maxLen(160, 'Where you found the item')
    )(values.found_location);
    if (!locationResult.ok) errors.found_location = locationResult.error;

    const dateResult = validate.compose(
      validate.isIsoDate('Date found'),
      validate.isDateNotFuture('Date found')
    )(values.found_on);
    if (!dateResult.ok) errors.found_on = dateResult.error;

    const nameResult = validate.compose(
      validate.required('Your name'),
      validate.minLen(2, 'Your name'),
      validate.maxLen(120, 'Your name')
    )(values.finder_name);
    if (!nameResult.ok) errors.finder_name = nameResult.error;

    const contact = values.contact_info;
    const contactDigits = contact.replace(/\D/g, '');
    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contact);
    const validPhone = contactDigits.length >= 7 && /^[0-9+()\-\s.]+$/.test(contact);
    if (!contact || contact.length > 160 || /:\/\/|www\./i.test(contact) || !(validEmail || validPhone)) {
      errors.contact_info = 'Enter a valid phone number or email address (160 characters or fewer).';
    }

    if (Object.keys(errors).length) return renderErrors();

    const sourceHash = antispam.hashSource(req.ip);
    const recentCount = await guestRecoveryModel.countRecentBySource(
      sourceHash,
      new Date(Date.now() - 24 * 60 * 60 * 1000)
    );
    if (recentCount >= antispam.MAX_PER_SOURCE_PER_DAY) {
      return renderErrors('Too many hand-in reports were sent from this connection. Please try again later.', 429);
    }

    try {
      await guestRecoveryModel.create({
        report_id: report.id,
        finder_name: nameResult.value,
        contact_info: contact,
        found_location: locationResult.value,
        found_on: dateResult.value,
        submitter_ip_hash: sourceHash,
      });
    } catch (err) {
      if (err.message === 'This lost report is no longer accepting found-item hand-ins.'
          || err.message === 'A found-item hand-in for this report is already being reviewed.') {
        return renderErrors(err.message);
      }
      throw err;
    }

    await notificationModel.notifyStaffOfGuestRecovery({
      report_id: report.id,
      reference_no: report.reference_no,
      title: report.title,
    });
    return res.redirect(303, '/qr/recovery/thanks?ref=' + encodeURIComponent(report.reference_no));
  } catch (err) {
    return next(err);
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
