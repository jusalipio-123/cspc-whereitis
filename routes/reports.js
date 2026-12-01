// routes/reports.js
// Rule: every POST redirects with 303 and shows a flash. Every GET is safe and
// idempotent. Client-side required attributes are convenience only 
const express = require('express');
const router = express.Router();
const reportModel = require('../models/reportModel');
const categoryModel = require('../models/categoryModel');
const locationModel = require('../models/locationModel');
const commentModel = require('../models/commentModel');
const notificationModel = require('../models/notificationModel');
const bookmarkModel = require('../models/bookmarkModel');
const claimModel = require('../models/claimModel');
const status = require('../lib/status');
const tagModel = require('../models/tagModel');
const matching = require('../lib/matching');
const validate = require('../middleware/validate');
const { requireIdentity } = require('../middleware/identity');
const upload = require('../middleware/upload');
const userModel = require('../models/userModel');
const antispam = require('../lib/antispam');
const captcha = require('../lib/captcha');
const quality = require('../lib/reportQuality');
const belongingModel = require('../models/belongingModel');
const qr = require('../lib/qr');

const MATCH_WINDOW_DAYS = Number(process.env.MATCH_WINDOW_DAYS) || 30;
const MAX_TAGS = 3;
const GUEST_REF_RE = /^LF-\d{4}-\d{4}$/;

// validateTags: checkboxes arrive as undefined, a single string, or an
// array. Coerce to an array, then check every id against the tags table
// (an allow-list). Returns the valid integer ids plus an error message.
function validateTags(rawTagIds, allTags) {
  const validIds = new Set(allTags.map((t) => t.id));
  const list = Array.isArray(rawTagIds) ? rawTagIds : rawTagIds ? [rawTagIds] : [];
  const ids = [];
  let sawInvalid = false;

  list.forEach((item) => {
    const parsed = validate.isInt({ min: 1 }, 'Tag')(item);
    if (!parsed.ok || !validIds.has(parsed.value)) {
      sawInvalid = true;
      return;
    }
    if (!ids.includes(parsed.value)) ids.push(parsed.value);
  });

  let error = null;
  if (sawInvalid) {
    error = 'Please choose tags from the list provided.';
  } else if (ids.length > MAX_TAGS) {
    error = 'Please pick at most ' + MAX_TAGS + ' tags.';
  }
  return { ids, error };
}

// Shared validation for report creation/editing, so POST / and
// POST /:reference/edit can never drift apart.
function validateReportFields(body, allTags, lookups) {
  lookups = lookups || {};
  const errors = {};
  const values = {};

  const kindResult = validate.oneOf(['lost', 'found'], 'Kind')(body.kind);
  values.kind = kindResult.value;
  if (!kindResult.ok) errors.kind = kindResult.error;

  const categoryResult = validate.isInt({ min: 1 }, 'Category')(body.category_id);
  values.category_id = categoryResult.value;
  if (!categoryResult.ok) errors.category_id = categoryResult.error;

  const locationResult = validate.isInt({ min: 1 }, 'Location')(body.location_id);
  values.location_id = locationResult.value;
  if (!locationResult.ok) errors.location_id = locationResult.error;

  // "Other (please specify)": when the chosen category / location is the
  // "Other" row, the reporter must type their own text; otherwise it is dropped.
  const pickedCategory = (lookups.categories || []).find((c) => c.id === categoryResult.value);
  values.category_other = '';
  if (pickedCategory && pickedCategory.is_other) {
    const r = validate.compose(
      validate.required('Item type'),
      validate.minLen(2, 'Item type'),
      validate.maxLen(60, 'Item type')
    )(body.category_other);
    values.category_other = r.value;
    if (!r.ok) errors.category_other = r.error.replace(/^.*$/, 'Please specify what kind of item it is (2 to 60 characters).');
  }
  const pickedLocation = (lookups.locations || []).find((l) => l.id === locationResult.value);
  values.location_other = '';
  if (pickedLocation && pickedLocation.is_other) {
    const r = validate.compose(
      validate.required('Location'),
      validate.minLen(2, 'Location'),
      validate.maxLen(120, 'Location')
    )(body.location_other);
    values.location_other = r.value;
    if (!r.ok) errors.location_other = 'Please specify the place (2 to 120 characters).';
  }

  const titleResult = validate.compose(
    validate.required('Title'),
    validate.minLen(5, 'Title'),
    validate.maxLen(120, 'Title')
  )(body.title);
  values.title = titleResult.value;
  if (!titleResult.ok) errors.title = titleResult.error;
  // Quality gate: only runs once the basic length rules pass, so a person
  // never sees two different title errors at the same time.
  if (titleResult.ok) {
    const titleQuality = quality.checkTitle(titleResult.value);
    if (!titleQuality.ok) errors.title = titleQuality.error;
  }

  const descriptionResult = validate.compose(
    validate.required('Description'),
    validate.minLen(20, 'Description'),
    validate.maxLen(1000, 'Description')
  )(body.description);
  values.description = descriptionResult.value;
  if (!descriptionResult.ok) errors.description = descriptionResult.error;
  if (descriptionResult.ok) {
    const descQuality = quality.checkDescription(descriptionResult.value);
    if (!descQuality.ok) errors.description = descQuality.error;
  }

  const occurredOnResult = validate.compose(
    validate.isIsoDate('Date'),
    validate.isDateNotFuture('Date')
  )(body.occurred_on);
  values.occurred_on = occurredOnResult.value;
  if (!occurredOnResult.ok) errors.occurred_on = occurredOnResult.error;

  // Guest found reports receive their public holding location only after
  // staff physically confirm the item has been handed in.
  if (kindResult.value === 'found' && !lookups.skipHoldingLocation) {
    const holdingResult = validate.compose(
      validate.required('Holding location'),
      validate.maxLen(160, 'Holding location')
    )(body.holding_location);
    values.holding_location = holdingResult.value;
    if (!holdingResult.ok) errors.holding_location = holdingResult.error;
  } else {
    values.holding_location = '';
  }

  // Claim verification (found items only). Ticking "protect" hides the description
  // and photo from every public page and requires one question that only the real
  // owner could answer. The answer is NOT stored: the finder judges it by looking
  // at the item. Lost reports always ignore these fields.
  values.protect_details = kindResult.value === 'found'
    && (body.protect_details === '1' || body.protect_details === 'on');
  values.verification_question = '';
  if (values.protect_details) {
    const qResult = validate.compose(
      validate.required('Verification question'),
      validate.minLen(8, 'Verification question'),
      validate.maxLen(200, 'Verification question')
    )(body.verification_question);
    values.verification_question = qResult.value;
    if (!qResult.ok) errors.verification_question = qResult.error;
  }

  const tagResult = validateTags(body.tag_ids, allTags);
  if (tagResult.error) errors.tag_ids = tagResult.error;

  // Optional photo link: plain http(s) only, so "javascript:" or "data:" URLs
  // can never end up inside an <img src>.
  const photoRaw = String(body.photo_url || '').trim();
  values.photo_url = photoRaw;
  if (photoRaw) {
    let validPhoto = photoRaw.length <= 500;
    if (validPhoto) {
      try {
        const u = new URL(photoRaw);
        validPhoto = u.protocol === 'http:' || u.protocol === 'https:';
      } catch (err) {
        validPhoto = false;
      }
    }
    if (!validPhoto) errors.photo_url = 'Enter a valid image link starting with http:// or https://';
  }

  return {
    values,
    errors,
    tagIds: tagResult.ids,
    ok: Object.keys(errors).length === 0,
  };
}

// GET /
// Public report list with filters, keyword search, tag filter, pagination.
router.get('/', async (req, res, next) => {
  try {
    const { kind, category, status, from, to, q, tag } = req.query;
    // The Nexus map links here with ?location_id=; the filter form uses ?location=. Accept both.
    const location = req.query.location || req.query.location_id;
    const mode = kind === 'lost' ? 'lost' : kind === 'found' ? 'found' : 'all';
    const sort = ['newest', 'oldest', 'recent', 'title'].includes(req.query.sort) ? req.query.sort : 'newest';
    const scope = req.query.scope === 'all' ? 'all' : 'active';
    let page = parseInt(req.query.page, 10);
    if (!Number.isInteger(page) || page < 1) page = 1;
    const perPage = mode === 'all' ? 15 : 12;

    const [categories, locations, allTags] = await Promise.all([
      categoryModel.list(),
      locationModel.list(),
      tagModel.listAll(),
    ]);

    // Unrecognised filter values degrade to "no filter" instead of a broken page.
    const categoryRow = category ? categories.find((c) => c.slug === category) : null;
    const locationRow = location ? locations.find((l) => String(l.id) === String(location)) : null;
    const tagRow = tag ? allTags.find((t) => t.slug === tag) : null;

    const result = await reportModel.list({
      kind: mode === 'all' ? null : mode,
      category_id: categoryRow ? categoryRow.id : null,
      location_id: locationRow ? locationRow.id : null,
      // A building also covers the rooms inside it (the map counts them together).
      location_ids: locationRow
        ? [locationRow.id, ...locations.filter((l) => l.parent_id === locationRow.id).map((l) => l.id)]
        : null,
      status: status || null,
      from: from || null,
      to: to || null,
      q: q || null,
      tag_slug: tagRow ? tagRow.slug : null,
      sort,
      // Lost / Found boards hide resolved items unless ?scope=all
      active_only: mode !== 'all' && scope === 'active',
      page,
      perPage,
    });

    // Each page type gets its own extra data.
    const extra = {};
    if (mode === 'all') {
      extra.overview = await reportModel.overview();
    } else {
      extra.facets = await reportModel.facets(mode);
      const unfiltered = !q && !category && !location && !tag && !from && !to && !status;
      if (mode === 'found' && page === 1 && unfiltered && scope === 'active') {
        extra.expiring = await reportModel.expiringSoon(60, 4);
      }
    }

    res.render('reports/list', {
      title: mode === 'lost' ? 'Lost items' : mode === 'found' ? 'Found items' : 'All reports',
      ...result,
      ...extra,
      mode,
      sort,
      scope,
      categories,
      locations,
      allTags,
      filters: { kind: mode === 'all' ? undefined : mode, category, location, status, from, to, q, tag },
    });
  } catch (err) {
    next(err);
  }
});

// GET /new
// Signed-in users get the full form. Guests get the short found-item form;
// a guest asking for ?kind=lost is sent to sign-in (the owner of a lost
// item needs an account to receive claims and messages).
router.get('/new', async (req, res, next) => {
  try {
    if (!req.identity) {
      if (req.query.kind === 'lost') {
        return res.redirect(303, '/sign-in?next=' + encodeURIComponent('/reports/new?kind=lost'));
      }
      const [categories, locations] = await Promise.all([
        categoryModel.list(),
        locationModel.listPublic(),
      ]);
      return res.render('reports/newGuest', {
        title: 'Report a found item',
        categories,
        locations,
        formToken: antispam.issueFormToken(),
        values: {
          kind: 'found',
          category_id: req.query.category_id || '',
          location_id: req.query.location_id || '',
        },
        errors: {},
      });
    }

    const [categories, locations, allTags] = await Promise.all([
      categoryModel.list(),
      locationModel.list(),
      tagModel.listAll(),
    ]);

    const prefillValues = {
      kind: req.query.kind === 'found' ? 'found' : req.query.kind === 'lost' ? 'lost' : '',
      category_id: req.query.category_id || '',
      location_id: req.query.location_id || '',
    };

    const fromBelongingCode = qr.normalizeCode(req.query.from_belonging);
    if (fromBelongingCode) {
      const belonging = await belongingModel.findByCode(fromBelongingCode);
      if (belonging && belonging.user_id === req.identity.userId) {
        prefillValues.kind = 'lost';
        prefillValues.title = belonging.title;
        prefillValues.category_id = String(belonging.category_id);
        prefillValues.category_other = belonging.category_other || '';
        const parts = [];
        if (belonging.brand_model) parts.push('Brand/Model: ' + belonging.brand_model + '.');
        if (belonging.public_note) parts.push(belonging.public_note);
        parts.push('Registered QR sticker code: ' + belonging.tag_code + '.');
        prefillValues.description = parts.join(' ');
        prefillValues.from_belonging = belonging.tag_code;
      }
    }

    res.render('reports/new', {
      title: 'Report an item',
      categories,
      locations,
      allTags,
      selectedTagIds: [],
     values: prefillValues,
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// GET /guest/thanks — echoes a well-formed reference only; no DB lookup,
// so a made-up number cannot be used to probe for someone else's report.
router.get('/guest/thanks', (req, res) => {
  const ref = typeof req.query.ref === 'string' && GUEST_REF_RE.test(req.query.ref) ? req.query.ref : '';
  const kind = req.query.kind === 'lost' ? 'lost' : 'found';
  res.render('reports/guestThanks', { title: 'Report received', ref, kind });
});

// POST /guest — public found-item report. Layered spam checks run first;
// the report stays private until staff confirm physical receipt and approve it.
router.post('/guest', upload.parsePhoto, async (req, res, next) => {
  async function renderErrors(errors) {
    const [categories, locations] = await Promise.all([
      categoryModel.list(),
      locationModel.listPublic(),
    ]);
    return res.status(422).render('reports/newGuest', {
      title: 'Report a found item',
      categories,
      locations,
      formToken: antispam.issueFormToken(),
      values: req.body,
      errors,
    });
  }

  try {
    if (req.body.kind !== 'found') {
      return renderErrors({ form: 'Guest reports can only be used for found items.' });
    }

    // Honeypot: a filled trap stores nothing and reveals nothing.
    if (String(req.body[antispam.HONEYPOT_FIELD] || '').trim()) {
      return renderErrors({ form: 'We could not submit your report. Please try again.' });
    }

    // Signed timestamp: rejects instant bot posts, stale tabs and forgeries.
    const token = antispam.checkFormToken(req.body.form_token);
    if (!token.ok) {
      return renderErrors({ form: 'This form has expired. Please reload the page and try again.' });
    }

    // CAPTCHA (Cloudflare Turnstile) before any database work.
    const human = await captcha.verify(req);
    if (!human.ok) return renderErrors({ form: human.message });

    const [categories, locations] = await Promise.all([
      categoryModel.list(),
      locationModel.listPublic(),
    ]);
    const validated = validateReportFields(req.body, [], {
      categories,
      locations,
      skipHoldingLocation: true,
    });
    const { values, errors } = validated;
    let ok = validated.ok;
    const dropoffResult = validate.oneOf(
      Object.keys(reportModel.OFFICE_RECEIPT_LOCATIONS),
      'Drop-off location'
    )(req.body.guest_dropoff_location);
    values.guest_dropoff_location = dropoffResult.value || '';
    if (!dropoffResult.ok) {
      errors.guest_dropoff_location = dropoffResult.error;
      ok = false;
    }

    // Optional staff-only contact details must still be usable if supplied.
    const contactName = validate.optional(validate.maxLen(120, 'Name'))(req.body.contact_name);
    if (!contactName.ok) errors.contact_name = contactName.error;
    const contactEmail = validate.optional(
      validate.compose(validate.maxLen(160, 'Email address'), validate.isEmailLoose('Email address'))
    )(req.body.contact_email);
    if (!contactEmail.ok) errors.contact_email = contactEmail.error;
    const contactPhone = validate.optional(validate.maxLen(20, 'Phone'))(req.body.contact_phone);
    if (!contactPhone.ok) errors.contact_phone = contactPhone.error;

    const photoErr = upload.checkPhoto(req);
    if (photoErr) {
      errors.photo = photoErr;
      ok = false;
    }

    if (antispam.containsLink(values.title) || antispam.containsLink(values.description)) {
      errors.description = 'Please remove links or web addresses from your report.';
      ok = false;
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const sourceHash = antispam.hashSource(req.ip);
    if ((await reportModel.countRecentGuestByIp(sourceHash, since)) >= antispam.MAX_PER_SOURCE_PER_DAY) {
      errors.form = 'Too many guest reports from this connection. Please try again later.';
      ok = false;
    }
    if (await reportModel.findDuplicateGuestTitle(values.title, since)) {
      errors.title = 'A report with this item name was submitted recently. Please check before sending another.';
      ok = false;
    }

    if (!ok) return renderErrors(errors);

    const created = await reportModel.createGuest({
      ...values,
      photo_url: upload.hasPhoto(req) ? await upload.savePhoto(req.file) : null,
      guest_contact_name: contactName.value || null,
      guest_contact_email: contactEmail.value ? contactEmail.value.toLowerCase() : null,
      guest_contact_phone: contactPhone.value || null,
      submitter_ip_hash: sourceHash,
    });
    await notificationModel.notifyStaffOfGuestReport(created);

    return res.redirect(
      303,
      '/reports/guest/thanks?ref=' + encodeURIComponent(created.reference_no) +
        '&kind=' + encodeURIComponent(values.kind)
    );
  } catch (err) {
    next(err);
  }
});

// POST /
router.post('/', requireIdentity, upload.parsePhoto, async (req, res, next) => {
  try {
    const [categories, locations, allTags] = await Promise.all([
      categoryModel.list(),
      locationModel.list(),
      tagModel.listAll(),
    ]);

    const validated = validateReportFields(req.body, allTags, { categories, locations });
    const { values, errors, tagIds } = validated;
    let ok = validated.ok;
    // The photo is optional (people may keep it private). If a file WAS chosen it
    // must still be a valid image; with no file the report simply has no photo
    // and the site shows a blank placeholder instead.
    const photoErr = upload.checkPhoto(req);
    if (photoErr) { errors.photo_url = photoErr; ok = false; }

    const fromBelongingCode = qr.normalizeCode(req.body.from_belonging);

    if (!ok) {
       if (fromBelongingCode) values.from_belonging = fromBelongingCode;
      return res.status(422).render('reports/new', {
        title: 'Report an item',
        categories,
        locations,
        allTags,
        selectedTagIds: tagIds,
        values,
        errors,
      });
    }

    const created = await reportModel.create({
      user_id: req.identity.userId,
      kind: values.kind,
      category_id: values.category_id,
      category_other: values.category_other,
      location_id: values.location_id,
      location_other: values.location_other,
      title: values.title,
      description: values.description,
      occurred_on: values.occurred_on,
      holding_location: values.holding_location || null,
      tag_ids: tagIds,
      photo_url: upload.hasPhoto(req) ? await upload.savePhoto(req.file) : null,
      hide_details: values.protect_details,
      verification_question: values.verification_question || null,
    });
    
     if (fromBelongingCode && values.kind === 'lost') {
      await belongingModel.linkReport(fromBelongingCode, req.identity.userId, created.id).catch(() => {});
    }


    // 303 (not 302/307) guarantees the browser follows up with a GET, so
    // a page refresh cannot resubmit the form (Post/Redirect/Get).
    const flashMessage = encodeURIComponent(
      'Report created. Save your reference number, or sign in to My Reports to track it.'
    );
    res.redirect(303, '/reports/' + created.reference_no + '?flash=ok:' + flashMessage);
  } catch (err) {
    next(err);
  }
});

// GET /:reference
// Public, permanent, shareable detail page (FR-10).
router.get('/:reference', async (req, res, next) => {
  try {
    const report = await reportModel.findByReference(req.params.reference);
    if (!report) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const viewer = req.identity ? await userModel.findById(req.identity.userId) : null;
    const isStaff = !!viewer && (viewer.role === 'staff' || viewer.role === 'admin');

    // A pending/rejected guest report is staff-only. Everyone else gets the
    // same 404 as a report that never existed, including its reference.
    if (report.moderation_status && report.moderation_status !== 'approved') {
      if (!isStaff) {
        return res.status(404).render('errors/404', { title: 'Not found' });
      }
    }

    // A report its uploader withdrew is visible to the uploader only.
    if (!reportModel.canView(report, req.identity)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    // Claim verification: a protected found item shows its description and photo
    // to the finder only. Everyone else (signed in or not) gets the masked version.
    const isFinder = !!req.identity && !!report.user_id && report.user_id === req.identity.userId;
    if (!isFinder) reportModel.maskHidden(report);

    const [comments, possibleMatches, claims] = await Promise.all([
      commentModel.listByReport(report.id),
      matching.suggestMatches(report.id, MATCH_WINDOW_DAYS),
      // Claims on this report are shown to its uploader only.
      req.identity && report.user_id === req.identity.userId
        ? claimModel.listByReport(report.id)
        : Promise.resolve([]),
    ]);

    const locals = {
      title: report.title + ' - ' + report.reference_no,
      report,
      comments,
      possibleMatches,
      claims,
      isStaff,
      bookmarked: false,
      identity: req.identity,
    };

    if (req.identity) {
      locals.bookmarked = await bookmarkModel.isBookmarked(req.identity.userId, report.id);
    }

    res.render('reports/detail', locals);
  } catch (err) {
    next(err);
  }
});

// GET /:reference/edit
router.get('/:reference/edit', requireIdentity, async (req, res, next) => {
  try {
    const report = await reportModel.findByReference(req.params.reference);

    // Not found, or found but not owned by this identity: both render the
    // SAME 404, so we never confirm to a non-owner that the report exists.
    if (!report || report.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    if (report.status !== 'open') {
      return res.status(404).render('errors/404', {
        title: 'Not found',
        flash: {
          type: 'err',
          message: 'This report can no longer be edited because its status is ' + report.status + '.',
        },
      });
    }

    const [categories, locations, allTags] = await Promise.all([
      categoryModel.list(),
      locationModel.list(),
      tagModel.listAll(),
    ]);

    res.render('reports/edit', {
      title: 'Edit ' + report.reference_no,
      categories,
      locations,
      allTags,
      selectedTagIds: (report.tags || []).map((t) => t.id),
      values: { ...report, protect_details: Number(report.hide_details) === 1 },
      errors: {},
      report,
    });
  } catch (err) {
    next(err);
  }
});

// POST /:reference/edit
router.post('/:reference/edit', requireIdentity, upload.parsePhoto, async (req, res, next) => {
  try {
    const report = await reportModel.findByReference(req.params.reference);

    if (!report || report.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    if (report.status !== 'open') {
      return res.status(404).render('errors/404', {
        title: 'Not found',
        flash: {
          type: 'err',
          message: 'This report can no longer be edited because its status is ' + report.status + '.',
        },
      });
    }

    const [categories, locations, allTags] = await Promise.all([
      categoryModel.list(),
      locationModel.list(),
      tagModel.listAll(),
    ]);

    // The kind of an existing report cannot change, so it always comes
    // from the stored report, never from the submitted form.
    const validated = validateReportFields(
      { ...req.body, kind: report.kind },
      allTags,
      { categories, locations }
    );
    const { values, errors, tagIds } = validated;
    let ok = validated.ok;
    const photoErr = upload.checkPhoto(req);
    if (photoErr) { errors.photo_url = photoErr; ok = false; }

    // Which photo does the report end up with?
    //   new file > pasted link > keep the stored upload (unless "remove" is ticked)
    const keepUpload = !req.body.remove_photo && upload.isUploadPath(report.photo_url);
    if (!values.photo_url && keepUpload && !upload.hasPhoto(req)) values.photo_url = report.photo_url;

    if (!ok) {
      values.photo_url = report.photo_url;
      return res.status(422).render('reports/edit', {
        title: 'Edit ' + report.reference_no,
        categories,
        locations,
        allTags,
        selectedTagIds: tagIds,
        values,
        errors,
        report,
      });
    }

    let finalPhoto = values.photo_url || null;
    if (upload.hasPhoto(req)) finalPhoto = await upload.savePhoto(req.file);
    values.photo_url = finalPhoto;

    await reportModel.updateWhileOpen(report.id, req.identity.userId, {
  title: values.title,
  description: values.description,
  category_id: values.category_id,
  category_other: values.category_other,
  location_id: values.location_id,
  location_other: values.location_other,
  occurred_on: values.occurred_on,
  holding_location: values.holding_location || null,
  photo_url: values.photo_url || null,
  hide_details: values.protect_details,
  verification_question: values.verification_question || null,
});

    if (report.photo_url && report.photo_url !== finalPhoto) await upload.removePhoto(report.photo_url);

    res.redirect(303, '/reports/' + report.reference_no + '?flash=ok:Report%20updated');
  } catch (err) {
    next(err);
  }
});

// POST /:reference/withdraw
router.post('/:reference/withdraw', requireIdentity, async (req, res, next) => {
  try {
    const report = await reportModel.findByReference(req.params.reference);

    if (!report || report.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    if (report.status !== 'open') {
      return res.status(404).render('errors/404', {
        title: 'Not found',
        flash: {
          type: 'err',
          message: 'This report can no longer be withdrawn because its status is ' + report.status + '.',
        },
      });
    }

    await reportModel.withdraw(report.id, req.identity.userId);

    res.redirect(303, '/reports/' + report.reference_no + '?flash=ok:Report%20withdrawn');
  } catch (err) {
    next(err);
  }
});

// POST /:reference/comments
router.post('/:reference/comments', requireIdentity, async (req, res, next) => {
  try {
    const report = await reportModel.findByReference(req.params.reference);

    // Any signed-in user may comment on a report they can see. Withdrawn
    // reports (owner-only) and reports not yet approved by staff stay
    // hidden, so they also cannot be commented on by anyone else.
    const isOwner = !!report && !!report.user_id && report.user_id === req.identity.userId;
    const notPublic = !!report && !!report.moderation_status && report.moderation_status !== 'approved';
    if (!report || !reportModel.canView(report, req.identity) || (notPublic && !isOwner)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const bodyResult = validate.compose(
      validate.required('Comment'),
      validate.minLen(1, 'Comment'),
      validate.maxLen(500, 'Comment')
    )(req.body.body);

    if (!bodyResult.ok) {
      return res.redirect(
        303,
        '/reports/' + report.reference_no + '?flash=err:' + encodeURIComponent(bodyResult.error) + '#comments'
      );
    }

    await commentModel.create({
      report_id: report.id,
      user_id: req.identity.userId,
      body: bodyResult.value,
    });

    // Tell the report's owner when somebody else comments. Never notify
    // people about their own comments; create() never throws, so a failed
    // notification cannot undo the comment.
    if (!isOwner) {
      await notificationModel.create({
        user_id: report.user_id,
        type: 'comment_added',
        report_id: report.id,
        body: 'New comment on ' + report.reference_no + ' (' + report.title + ')',
        link: '/reports/' + report.reference_no + '#comments',
      });
    }

    res.redirect(303, '/reports/' + report.reference_no + '?flash=ok:Comment%20added#comments');
  } catch (err) {
    next(err);
  }
});

// POST /:reference/returned
// Owner-only: close a recovered lost report or record a claimed item's handover.
router.post('/:reference/returned', requireIdentity, async (req, res, next) => {
  try {
    const report = await reportModel.findByReference(req.params.reference);
    if (!report || report.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }
    const back = '/reports/' + report.reference_no;

    if (!status.canTransition(report.status, 'returned')) {
      return res.redirect(303, back + '?flash=err:' + encodeURIComponent('That status change is not allowed from ' + report.status + '.'));
    }

    const selfFound = report.kind === 'lost' && ['open', 'matched'].includes(report.status);
    if (!selfFound && report.status !== 'claimed') {
      return res.redirect(303, back + '?flash=err:' + encodeURIComponent('Only an active lost report or a claimed item can be marked returned.'));
    }

    const returnedToResult = validate.compose(
      validate.required('Returned to'),
      validate.minLen(2, 'Returned to'),
      validate.maxLen(120, 'Returned to')
    )(selfFound ? report.reporter_name : req.body.returned_to);
    if (!returnedToResult.ok) {
      return res.redirect(303, back + '?flash=err:' + encodeURIComponent(returnedToResult.error));
    }

    const updated = await reportModel.markReturned(report.id, returnedToResult.value, req.identity.userId);
    if (!updated) {
      return res.redirect(303, back + '?flash=err:' + encodeURIComponent('The report could not be updated. Refresh and try again.'));
    }

    const message = selfFound
      ? 'Your lost report was marked as returned.'
      : 'Marked as returned. Item reunited with its owner.';
    res.redirect(303, back + '?flash=yay:' + encodeURIComponent(message));
  } catch (err) {
    next(err);
  }
});

// POST /:reference/bookmark
router.post('/:reference/bookmark', requireIdentity, async (req, res, next) => {
  try {
    const report = await reportModel.findByReference(req.params.reference);
    if (!report || report.moderation_status !== 'approved' || !reportModel.canView(report, req.identity)) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    await bookmarkModel.toggle(req.identity.userId, report.id);

    res.redirect(303, '/reports/' + report.reference_no + '?flash=ok:Bookmark%20updated');
  } catch (err) {
    next(err);
  }
});

module.exports = router;