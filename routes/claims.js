// routes/claims.js
// Rule: every POST redirects with 303 and shows a flash. Every GET is safe and
// idempotent. Client-side required attributes are convenience only — anyone
// can send this request with curl and skip the form entirely, so we always
// validate on the server.

const express = require('express');
const router = express.Router();
const claimModel = require('../models/claimModel');
const reportModel = require('../models/reportModel');
const validate = require('../middleware/validate');
const { requireIdentity } = require('../middleware/identity');
const { requireViewer } = require('../middleware/roles');
const notificationModel = require('../models/notificationModel');
const guestClaimRequestModel = require('../models/guestClaimRequestModel');
const antispam = require('../lib/antispam');
const captcha = require('../lib/captcha');

// Shared validation for the claim form — used by both the pre-check and
// the actual POST /, so the rules can never drift apart.
function validateClaimFields(body) {
  const errors = {};
  const values = {};

  const refResult = validate.required('Report reference')(body.report_reference);
  values.report_reference = refResult.value;
  if (!refResult.ok) {
    errors.report_reference = refResult.error;
  }

  const proofResult = validate.compose(
    validate.required('Proof of ownership'),
    validate.minLen(30, 'Proof of ownership'),
    validate.maxLen(1000, 'Proof of ownership')
  )(body.proof_text);
  values.proof_text = proofResult.value;
  if (!proofResult.ok) {
    errors.proof_text = proofResult.error;
  }

  const featuresResult = validate.compose(
    validate.required('Distinguishing features'),
    validate.minLen(30, 'Distinguishing features'),
    validate.maxLen(500, 'Distinguishing features')
  )(body.distinguishing_features);
  values.distinguishing_features = featuresResult.value;
  if (!featuresResult.ok) {
    errors.distinguishing_features = featuresResult.error;
  }

  return { values, errors, ok: Object.keys(errors).length === 0 };
}

// Claim verification: when the finder set a question, the claimant must answer it.
// Kept separate from validateClaimFields because it needs the loaded report.
function validateAnswer(body, report, values, errors) {
  values.verification_answer = '';
  if (!report || !report.verification_question) return;
  const r = validate.compose(
    validate.required('Your answer'),
    validate.minLen(2, 'Your answer'),
    validate.maxLen(500, 'Your answer')
  )(body.verification_answer);
  values.verification_answer = r.value;
  if (!r.ok) errors.verification_answer = r.error;
}

// Staff reach the claimant through this, so it must look like a real email or phone number.
// Email is preferred, but staff decide how to follow up. Links are rejected separately.
const CONTACT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
function validateContactInfo(value) {
  const v = String(value || '').trim();
  if (!v) return { ok: false, value: v, error: 'Contact information is required.' };
  if (v.length > 160) return { ok: false, value: v, error: 'Contact information must be 160 characters or fewer.' };
  if (/:\/\/|www\./i.test(v)) {
    return { ok: false, value: v, error: 'Enter an email address or phone number, not a link.' };
  }
  if (v.includes('@')) {
    if (!CONTACT_EMAIL_RE.test(v)) {
      return { ok: false, value: v, error: 'Enter a valid email address, for example name@gmail.com.' };
    }
    return { ok: true, value: v, error: null };
  }
  const digits = v.replace(/\D/g, '');
  if (digits.length < 7 || !/^[0-9+()\-\s.]+$/.test(v)) {
    return { ok: false, value: v, error: 'Enter a valid email address or phone number.' };
  }
  return { ok: true, value: v, error: null };
}

function validateGuestClaimFields(body, report) {
  const errors = {};
  const values = {};
  const nameResult = validate.compose(
    validate.required('Your name'),
    validate.minLen(2, 'Your name'),
    validate.maxLen(120, 'Your name')
  )(body.claimant_name);
  values.claimant_name = nameResult.value;
  if (!nameResult.ok) errors.claimant_name = nameResult.error;

  const contactResult = validateContactInfo(body.contact_info);
  values.contact_info = contactResult.value;
  if (!contactResult.ok) errors.contact_info = contactResult.error;

  const proofResult = validate.compose(
    validate.required('Proof of ownership'),
    validate.minLen(30, 'Proof of ownership'),
    validate.maxLen(1000, 'Proof of ownership')
  )(body.proof_text);
  values.proof_text = proofResult.value;
  if (!proofResult.ok) errors.proof_text = proofResult.error;

  const featuresResult = validate.compose(
    validate.required('Distinguishing features'),
    validate.minLen(30, 'Distinguishing features'),
    validate.maxLen(500, 'Distinguishing features')
  )(body.distinguishing_features);
  values.distinguishing_features = featuresResult.value;
  if (!featuresResult.ok) errors.distinguishing_features = featuresResult.error;

  values.verification_answer = '';
  if (report.verification_question) {
    const answerResult = validate.compose(
      validate.required('Your answer'),
      validate.minLen(2, 'Your answer'),
      validate.maxLen(500, 'Your answer')
    )(body.verification_answer);
    values.verification_answer = answerResult.value;
    if (!answerResult.ok) errors.verification_answer = answerResult.error;
  }
  return { values, errors, ok: Object.keys(errors).length === 0 };
}

function isClaimableReport(report) {
  return !!report && report.kind === 'found' && report.moderation_status === 'approved'
    && ['open', 'matched'].includes(report.status);
}

router.get('/guest/new', async (req, res, next) => {
  const reportReference = typeof req.query.report === 'string' ? req.query.report : '';
  if (req.identity) {
    return res.redirect(303, `/claims/new?report=${encodeURIComponent(reportReference)}`);
  }

  try {
    const report = await reportModel.findByReference(reportReference);
    if (!isClaimableReport(report)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    reportModel.maskHidden(report);
    res.render('claims/guestNew', {
      title: `Request in-person claim — ${report.reference_no}`,
      report,
      formToken: antispam.issueFormToken(),
      values: {},
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// GET /guest/thanks — confirmation shown after a guest claim request. Echoes a well-formed
// reference only (no DB lookup), so a made-up number cannot be used to probe for reports.
router.get('/guest/thanks', (req, res) => {
  const ref = typeof req.query.ref === 'string' && /^LF-\d{4}-\d{4}$/.test(req.query.ref) ? req.query.ref : '';
  res.render('claims/guestThanks', { title: 'Claim request received', ref });
});

router.post('/guest', async (req, res, next) => {
  const body = req.body || {};
  const reportReference = typeof body.report_reference === 'string' ? body.report_reference : '';
  if (req.identity) {
    return res.redirect(303, `/claims/new?report=${encodeURIComponent(reportReference)}`);
  }

  async function renderErrors(report, errors, values) {
    reportModel.maskHidden(report);
    return res.status(422).render('claims/guestNew', {
      title: `Request in-person claim — ${report.reference_no}`,
      report,
      formToken: antispam.issueFormToken(),
      values,
      errors,
    });
  }

  try {
    if (String(body[antispam.HONEYPOT_FIELD] || '').trim()) {
      const report = await reportModel.findByReference(reportReference);
      if (!isClaimableReport(report)) {
        return res.status(404).render('errors/404', { title: 'Not found' });
      }
      return renderErrors(report, { form: 'We could not submit your request. Please try again.' }, body);
    }

    const token = antispam.checkFormToken(body.form_token);
    const report = await reportModel.findByReference(reportReference);
    if (!isClaimableReport(report)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    if (!token.ok) {
      const message = token.reason === 'too-fast'
        ? 'Please take a moment to complete the form, then submit it again.'
        : 'This form has expired. Reload the page and try again.';
      return renderErrors(report, { form: message }, body);
    }

    const human = await captcha.verify(req);
    if (!human.ok) return renderErrors(report, { form: human.message }, body);

    const { values, errors } = validateGuestClaimFields(body, report);
    if (antispam.containsLink(values.proof_text) || antispam.containsLink(values.distinguishing_features)) {
      errors.form = 'Links are not allowed in a claim request.';
    }

    const sourceHash = antispam.hashSource(req.ip);
    const recentCount = await guestClaimRequestModel.countRecentBySource(
      sourceHash,
      new Date(Date.now() - 24 * 60 * 60 * 1000)
    );
    if (recentCount >= antispam.MAX_PER_SOURCE_PER_DAY) {
      errors.form = 'Too many requests were sent from this connection. Please try again later.';
    }

    if (Object.keys(errors).length) return renderErrors(report, errors, values);

    try {
      await guestClaimRequestModel.create({
        report_id: report.id,
        claimant_name: values.claimant_name,
        contact_info: values.contact_info,
        proof_text: values.proof_text,
        distinguishing_features: values.distinguishing_features,
        verification_answer: values.verification_answer || null,
        submitter_ip_hash: sourceHash,
      });
      await notificationModel.notifyStaffOfGuestClaimRequest({
        report_id: report.id,
        reference_no: report.reference_no,
        claimant_name: values.claimant_name,
      });
    } catch (err) {
      if (err.message === 'This report is no longer accepting in-person claim requests.') {
        return renderErrors(report, { form: err.message }, values);
      }
      throw err;
    }

    res.redirect(303, `/claims/guest/thanks?ref=${encodeURIComponent(report.reference_no)}`);
  } catch (err) {
    next(err);
  }
});

// Keep a return path when redirecting guests to sign in before they claim.
router.get('/new', async (req, res, next) => {
  if (!req.identity) {
    const reportRef = req.query.report || '';
    const target = `/claims/new${reportRef ? `?report=${encodeURIComponent(reportRef)}` : ''}`;
    return res.redirect(303, `/my-reports/sign-in?next=${encodeURIComponent(target)}`);
  }

  try {
    const report = await reportModel.findByReference(req.query.report);

    if (!report || report.moderation_status !== 'approved' || !reportModel.canView(report, req.identity)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    if (req.identity && report.user_id && report.user_id === req.identity.userId) {
      return res.status(403).render('errors/404', {
        title: 'Cannot file claim',
        flash: { type: 'err', message: 'You posted this report, so you cannot claim it. Claims are for other people who think the item is theirs.' },
      });
    }

    if (report.kind !== 'found') {
      return res.status(422).render('errors/404', {
        title: 'Cannot file claim',
        flash: { type: 'err', message: 'Claims can only be filed against found items.' },
      });
    }

    if (['claimed', 'returned', 'archived'].includes(report.status)) {
      return res.status(422).render('errors/404', {
        title: 'Cannot file claim',
        flash: { type: 'err', message: 'This item has already been resolved.' },
      });
    }

    const existingClaim = await claimModel.findByReportAndUser(report.id, req.identity.userId);
    if (existingClaim && existingClaim.status === 'pending') {
      return res.redirect(303, '/my-reports?flash=err:You%20already%20have%20a%20claim%20on%20this%20report');
    }

    // The claimant sees the question, never the hidden description or photo.
    reportModel.maskHidden(report);

    res.render('claims/new', {
      title: `File a claim — ${report.reference_no}`,
      report,
      values: { report_reference: report.reference_no },
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /
router.post('/', requireIdentity, async (req, res, next) => {
  try {
    const { values, errors, ok } = validateClaimFields(req.body);

    // A blank/invalid report_reference means there's no report to
    // re-render the form against — treat that as a 404 rather than
    // trying to render claims/new with report: null.
    const report = values.report_reference
      ? await reportModel.findByReference(values.report_reference)
      : null;

    if (!report || report.moderation_status !== 'approved' || !reportModel.canView(report, req.identity)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    // Never let a re-rendered form (or anything below) expose hidden details.
    reportModel.maskHidden(report);
    validateAnswer(req.body, report, values, errors);

    if (!ok || errors.verification_answer) {
      return res.status(422).render('claims/new', {
        title: `File a claim — ${report.reference_no}`,
        report,
        values,
        errors,
      });
    }

    if (req.identity && report.user_id && report.user_id === req.identity.userId) {
      return res.status(403).render('errors/404', {
        title: 'Cannot file claim',
        flash: { type: 'err', message: 'You posted this report, so you cannot claim it. Claims are for other people who think the item is theirs.' },
      });
    }

    if (report.kind !== 'found') {
      return res.status(422).render('errors/404', {
        title: 'Cannot file claim',
        flash: { type: 'err', message: 'Claims can only be filed against found items.' },
      });
    }

    if (['claimed', 'returned', 'archived'].includes(report.status)) {
      return res.status(422).render('errors/404', {
        title: 'Cannot file claim',
        flash: { type: 'err', message: 'This item has already been resolved.' },
      });
    }

    let claim;
    try {
      claim = await claimModel.create({
        report_id: report.id,
        claimant_user_id: req.identity.userId,
        proof_text: values.proof_text,
        distinguishing_features: values.distinguishing_features,
        verification_answer: values.verification_answer || null,
      });
    } catch (err) {
      // claimModel.create() already translates MySQL errno 1062 (the
      // UNIQUE (report_id, claimant_user_id) key) into this friendly
      // message — catch it here and re-render the form instead of
      // letting it fall through to the generic error handler.
      if (err.message === 'You have already filed a claim on this report.') {
        return res.status(422).render('claims/new', {
          title: `File a claim — ${report.reference_no}`,
          report,
          values,
          errors: { report_reference: err.message },
        });
      }
      if (err.message === 'This report is no longer accepting claims.') {
        return res.redirect(303, `/reports/${report.reference_no}?flash=err:${encodeURIComponent(err.message)}`);
      }
      throw err;
    }

    // Tell the report's owner: they are the one who decides this claim.
    await notificationModel.create({
      user_id: report.user_id,
      type: 'claim_filed',
      report_id: report.id,
      body: 'Someone filed a claim on ' + report.reference_no + ' (' + report.title + ')',
      link: '/reports/' + report.reference_no,
    });

    // 303 so a page refresh re-fetches the claim detail page with a GET
    // instead of resubmitting this claim a second time.
    res.redirect(303, `/claims/${claim.id}?flash=ok:Claim%20filed`);
  } catch (err) {
    next(err);
  }
});

// Claim details are visible to the claimant, the registered report owner,
// or Staff/Admin reviewing a claim on a guest report.
async function loadClaimForViewer(req, res) {
  const claim = await claimModel.findById(req.params.id);
  const report = claim ? await reportModel.findById(claim.report_id) : null;
  const userId = req.identity.userId;

  const isClaimant = !!claim && claim.claimant_user_id === userId;
  const isOwner = !!report && !!report.user_id && report.user_id === userId;
  const canReviewGuest = !!report && report.submitter_type === 'guest'
    && ['staff', 'admin'].includes(req.viewer.role) && !isClaimant;

  if (!claim || !report || (!isClaimant && !isOwner && !canReviewGuest)) {
    res.status(404).render('errors/404', { title: 'Not found' });
    return null;
  }
  return { claim, report, isOwner, isClaimant, canReviewGuest };
}

// GET /:id
router.get('/:id', requireViewer, async (req, res, next) => {
  try {
    const ctx = await loadClaimForViewer(req, res);
    if (!ctx) return;
    const { claim, report, isOwner, isClaimant, canReviewGuest } = ctx;

    // A claimant must not read the hidden description/photo while their claim is
    // pending or rejected; the finder always can, and an approved claimant can.
    if (!isOwner && claim.status !== 'approved') reportModel.maskHidden(report);

    res.render('claims/detail', {
      title: `Claim on ${claim.reference_no}`,
      claim,
      report,
      isOwner,
      isClaimant,
      canReviewGuest,
      canDecide: claim.status === 'pending' && (isOwner || canReviewGuest),
    });
  } catch (err) {
    next(err);
  }
});

// POST /:id/approve  (report owner only)
router.post('/:id/approve', requireViewer, async (req, res, next) => {
  try {
    const ctx = await loadClaimForViewer(req, res);
    if (!ctx) return;
    const { claim, report, isOwner, isClaimant, canReviewGuest } = ctx;

    if (isClaimant || (!isOwner && !canReviewGuest)) {
      return res.status(403).render('errors/404', {
        title: 'Not allowed',
        flash: { type: 'err', message: 'Only the report owner may decide registered-report claims. Staff or admins review claims on guest reports.' },
      });
    }

    if (['returned', 'archived'].includes(report.status)) {
      return res.redirect(303, `/claims/${claim.id}?flash=err:${encodeURIComponent('This report is already closed.')}`);
    }

    const noteResult = validate.optional(validate.maxLen(255, 'Decision note'))(req.body.note);
    const note = noteResult.value || null;

    try {
      // claimModel.approve runs in one transaction: it approves this
      // claim, auto-rejects every other pending claim on the same
      // report, and sets the report's status to 'claimed' (FR-06).
      await claimModel.approve(claim.id, req.viewer.id, note);
    } catch (err) {
      if (err.message === 'This claim was already decided.') {
        return res.redirect(303, `/claims/${claim.id}?flash=err:${encodeURIComponent(err.message)}`);
      }
      if (err.message === 'This report is already closed.') {
        return res.redirect(303, `/claims/${claim.id}?flash=err:${encodeURIComponent(err.message)}`);
      }
      throw err;
    }

    await notificationModel.create({
      user_id: claim.claimant_user_id,
      type: 'claim_decided',
      report_id: claim.report_id,
      body: 'Your claim on ' + claim.reference_no + ' was approved',
      link: '/claims/' + claim.id,
    });

    res.redirect(303, `/claims/${claim.id}?flash=yay:Claim%20approved.%20Item%20reunited%20with%20its%20owner.`);
  } catch (err) {
    next(err);
  }
});

// POST /:id/reject  (report owner only)
router.post('/:id/reject', requireViewer, async (req, res, next) => {
  try {
    const ctx = await loadClaimForViewer(req, res);
    if (!ctx) return;
    const { claim, isOwner, isClaimant, canReviewGuest } = ctx;

    if (isClaimant || (!isOwner && !canReviewGuest)) {
      return res.status(403).render('errors/404', {
        title: 'Not allowed',
        flash: { type: 'err', message: 'Only the report owner may decide registered-report claims. Staff or admins review claims on guest reports.' },
      });
    }

    const noteResult = validate.compose(
      validate.required('Reason'),
      validate.minLen(5, 'Reason'),
      validate.maxLen(255, 'Reason')
    )(req.body.note);

    if (!noteResult.ok) {
      return res.redirect(303, `/claims/${claim.id}?flash=err:${encodeURIComponent(noteResult.error)}`);
    }

    try {
      await claimModel.reject(claim.id, req.viewer.id, noteResult.value);
    } catch (err) {
      if (err.message === 'This claim was already decided.') {
        return res.redirect(303, `/claims/${claim.id}?flash=err:${encodeURIComponent(err.message)}`);
      }
      throw err;
    }

    await notificationModel.create({
      user_id: claim.claimant_user_id,
      type: 'claim_decided',
      report_id: claim.report_id,
      body: 'Your claim on ' + claim.reference_no + ' was not approved',
      link: '/claims/' + claim.id,
    });

    res.redirect(303, `/claims/${claim.id}?flash=ok:Claim%20rejected`);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
