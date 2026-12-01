// routes/messages.js
// Direct messages between REGISTERED users. A thread is always about one
// report: it is started from that report's page and goes to the report's owner.
// Rule: every POST redirects with 303 and shows a flash. Every GET is safe and
// idempotent in effect (opening a thread marks its messages read, and
// repeating that changes nothing further).

const express = require('express');
const router = express.Router();
const messageModel = require('../models/messageModel');
const reportModel = require('../models/reportModel');
const commentModel = require('../models/commentModel');
const userModel = require('../models/userModel');
const notificationModel = require('../models/notificationModel');
const validate = require('../middleware/validate');
const { requireIdentity } = require('../middleware/identity');

const MAX_MESSAGES_PER_HOUR = 20;

router.use(requireIdentity);

const bodyRule = validate.compose(
  validate.required('Message'),
  validate.maxLen(1000, 'Message')
);

async function overLimit(userId) {
  return (await messageModel.countRecentBySender(userId, 60)) >= MAX_MESSAGES_PER_HOUR;
}

// who can be messaged about this report? Returns { report, recipient } or { error, status }.
// With no `to`, the recipient is the report's poster (the original behaviour). With `to` (the
// "Message" button on a comment), it is that person, but only if they posted the report or
// commented on it, so messages always stay tied to a report both people are part of.
async function messageableReport(reference, viewerId, toParam) {
  const report = await reportModel.findByReference(reference);
  // Withdrawn reports are visible to their uploader only.
  if (!report || !reportModel.canView(report, { userId: viewerId })) return { status: 404 };

  let recipientId = report.user_id;
  const hasTo = toParam !== undefined && toParam !== null && String(toParam) !== '';
  if (hasTo) {
    const t = validate.isInt({ min: 1 }, 'Person')(String(toParam));
    if (!t.ok) return { status: 404 };
    recipientId = t.value;
  }
  if (!recipientId) return { status: 422, error: 'This report was posted without an account, so it cannot receive messages. Please open the report for other ways to help.' };
  if (recipientId === viewerId) {
    return { status: 422, error: report.user_id === viewerId && !hasTo ? 'This is your own report.' : 'You cannot message yourself.' };
  }
  if (recipientId !== report.user_id && !(await commentModel.hasCommented(report.id, recipientId))) {
    return { status: 422, error: 'That person has not commented on this report.' };
  }
  const recipient = await userModel.findById(recipientId);
  if (!recipient) return { status: 404 };

  // A protected item's photo stays hidden from everyone except its own finder.
  if (!(report.user_id && report.user_id === viewerId)) reportModel.maskHidden(report);
  return { report, recipient };
}

// GET /messages  (inbox)
router.get('/', async (req, res, next) => {
  try {
    const conversations = await messageModel.listForUser(req.identity.userId);
    res.render('messages/inbox', { title: 'Messages', conversations, me: req.identity.userId });
  } catch (err) {
    next(err);
  }
});

// GET /messages/new?report=LF-YYYY-NNNN
router.get('/new', async (req, res, next) => {
  try {
    const result = await messageableReport(String(req.query.report || ''), req.identity.userId, req.query.to);
    if (result.status === 404) return res.status(404).render('errors/404', { title: 'Not found' });
    if (result.error) {
      return res.redirect(303, '/reports/' + encodeURIComponent(req.query.report) + '?flash=err:' + encodeURIComponent(result.error));
    }
    // One thread per person per report: reopen it instead of starting another.
    const existing = await messageModel.findExisting(result.report.id, req.identity.userId, result.recipient.id);
    if (existing) return res.redirect(303, '/messages/' + existing);

    // "I found this" button on a lost report: start the chat with a ready-made message.
    const r = result.report;
    const prefill = (r.kind === 'lost' && String(req.query.intent || '') === 'found' && result.recipient.id === r.user_id)
      ? 'Hi! I think I found your lost item: ' + r.title + ' (' + r.reference_no + '). Can you describe it so I can confirm it\'s yours?'
      : '';
    res.render('messages/new', { title: 'Send a message', report: r, recipient: result.recipient, values: { body: prefill }, errors: {} });
  } catch (err) {
    next(err);
  }
});

// POST /messages  (start a thread + first message)
router.post('/', async (req, res, next) => {
  try {
    const result = await messageableReport(String(req.body.report_reference || ''), req.identity.userId, req.body.to_user_id);
    if (result.status === 404) return res.status(404).render('errors/404', { title: 'Not found' });
    if (result.error) {
      return res.redirect(303, '/reports/' + encodeURIComponent(req.body.report_reference) + '?flash=err:' + encodeURIComponent(result.error));
    }
    const report = result.report;
    const recipient = result.recipient;

    const bodyResult = bodyRule(req.body.body);
    if (!bodyResult.ok) {
      return res.status(422).render('messages/new', {
        title: 'Send a message', report, recipient, values: { body: bodyResult.value }, errors: { body: bodyResult.error },
      });
    }
    if (await overLimit(req.identity.userId)) {
      return res.status(429).render('messages/new', {
        title: 'Send a message', report, recipient, values: { body: bodyResult.value },
        errors: { body: 'You have sent a lot of messages in the last hour. Please try again later.' },
      });
    }

    const convId = await messageModel.findOrCreateConversation(report.id, recipient.id, req.identity.userId);
    await messageModel.addMessage(convId, req.identity.userId, bodyResult.value);
    await notificationModel.create({
      user_id: recipient.id,
      type: 'message_received',
      report_id: report.id,
      body: 'New message about ' + report.reference_no,
      link: '/messages/' + convId,
    });

    res.redirect(303, '/messages/' + convId + '?flash=ok:Message%20sent');
  } catch (err) {
    next(err);
  }
});

// POST /messages/found  ("I found this" button on a LOST report)
// One tap: opens the conversation with the owner and sends the first message,
// "I found this", which the chat shows as a reply to the owner's item photo.
// If the finder already has a conversation about this report, it is simply
// reopened (no duplicate "I found this" is sent).
router.post('/found', async (req, res, next) => {
  try {
    const reference = String(req.body.report_reference || '');
    const result = await messageableReport(reference, req.identity.userId);
    if (result.status === 404) return res.status(404).render('errors/404', { title: 'Not found' });
    if (result.error) {
      return res.redirect(303, '/reports/' + encodeURIComponent(reference) + '?flash=err:' + encodeURIComponent(result.error));
    }
    const report = result.report;

    if (report.kind !== 'lost' || report.status !== 'open') {
      return res.redirect(303, '/reports/' + report.reference_no + '?flash=err:' +
        encodeURIComponent('This item is no longer listed as missing.'));
    }

    const existing = await messageModel.findExisting(report.id, req.identity.userId, report.user_id);
    if (existing) {
      return res.redirect(303, '/messages/' + existing + '?flash=ok:' +
        encodeURIComponent('You already contacted this owner. Continue the conversation here.') + '#latest');
    }

    if (await overLimit(req.identity.userId)) {
      return res.redirect(303, '/reports/' + report.reference_no + '?flash=err:' +
        encodeURIComponent('You have sent a lot of messages in the last hour. Please try again later.'));
    }

    const convId = await messageModel.findOrCreateConversation(report.id, report.user_id, req.identity.userId);
    await messageModel.addMessage(convId, req.identity.userId, 'I found this');
    await notificationModel.create({
      user_id: report.user_id,
      type: 'message_received',
      report_id: report.id,
      body: 'Someone says they found your lost item: ' + report.title + ' (' + report.reference_no + ')',
      link: '/messages/' + convId,
    });

    res.redirect(303, '/messages/' + convId + '?flash=ok:' + encodeURIComponent('The owner has been told you found this.') + '#latest');
  } catch (err) {
    next(err);
  }
});

// GET /messages/:id
router.get('/:id', async (req, res, next) => {
  try {
    const idResult = validate.isInt({ min: 1 }, 'Conversation')(req.params.id);
    const conv = idResult.ok ? await messageModel.getForUser(idResult.value, req.identity.userId) : null;
    if (!conv) return res.status(404).render('errors/404', { title: 'Not found' });

    await messageModel.markThreadRead(conv.id, req.identity.userId);
    await notificationModel.markLinkRead(req.identity.userId, '/messages/' + conv.id);
    // The nav badge was counted before this thread was opened; recount so it is right on this very page.
    try {
      res.locals.unreadMessages = await messageModel.unreadTotal(req.identity.userId);
      res.locals.unreadCount = (res.locals.unreadNotifs || 0) + res.locals.unreadMessages;
    } catch (e) { /* keep the earlier numbers */ }
    const messages = await messageModel.listMessages(conv.id, req.identity.userId);

    res.render('messages/thread', {
      title: 'Messages about ' + conv.reference_no,
      conv,
      messages,
      me: req.identity.userId,
      values: {},
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /messages/:id  (reply)
router.post('/:id', async (req, res, next) => {
  try {
    const idResult = validate.isInt({ min: 1 }, 'Conversation')(req.params.id);
    const conv = idResult.ok ? await messageModel.getForUser(idResult.value, req.identity.userId) : null;
    if (!conv) return res.status(404).render('errors/404', { title: 'Not found' });

    const bodyResult = bodyRule(req.body.body);
    let error = bodyResult.ok ? null : bodyResult.error;
    if (!error && (await overLimit(req.identity.userId))) {
      error = 'You have sent a lot of messages in the last hour. Please try again later.';
    }
    if (error) {
      const messages = await messageModel.listMessages(conv.id, req.identity.userId);
      return res.status(error.includes('hour') ? 429 : 422).render('messages/thread', {
        title: 'Messages about ' + conv.reference_no,
        conv, messages, me: req.identity.userId,
        values: { body: bodyResult.value }, errors: { body: error },
      });
    }

    await messageModel.addMessage(conv.id, req.identity.userId, bodyResult.value);
    const other = conv.owner_user_id === req.identity.userId ? conv.starter_user_id : conv.owner_user_id;
    await notificationModel.create({
      user_id: other,
      type: 'message_received',
      report_id: conv.report_id,
      body: 'New message about ' + conv.reference_no,
      link: '/messages/' + conv.id,
    });

    res.redirect(303, '/messages/' + conv.id + '#latest');
  } catch (err) {
    next(err);
  }
});

// POST /messages/:id/messages/:mid/react  (reaction = like | heart | haha | angry)
// Tapping your current reaction again removes it. Works with fetch (JSON) and, as a
// fallback, a plain form post that redirects back to the message.
router.post('/:id/messages/:mid/react', async (req, res, next) => {
  try {
    const wantsJson = req.accepts(['html', 'json']) === 'json';
    const idResult = validate.isInt({ min: 1 }, 'Conversation')(req.params.id);
    const midResult = validate.isInt({ min: 1 }, 'Message')(req.params.mid);
    const conv = idResult.ok ? await messageModel.getForUser(idResult.value, req.identity.userId) : null;
    if (!conv || !midResult.ok || !(await messageModel.messageInConversation(midResult.value, conv.id))) {
      return wantsJson ? res.status(404).json({ error: 'Not found' }) : res.status(404).render('errors/404', { title: 'Not found' });
    }
    const reaction = String((req.body || {}).reaction || '');
    const summary = await messageModel.toggleReaction(midResult.value, req.identity.userId, reaction);
    if (!summary) {
      return wantsJson ? res.status(422).json({ error: 'Unknown reaction' })
        : res.redirect(303, '/messages/' + conv.id + '#msg-' + midResult.value);
    }
    if (wantsJson) return res.json({ ok: true, reactions: summary });
    return res.redirect(303, '/messages/' + conv.id + '#msg-' + midResult.value);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
