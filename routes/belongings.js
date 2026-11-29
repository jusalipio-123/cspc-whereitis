// routes/belongings.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Belongings Vault & "Register Belonging" flow.
// Signed-in users register personal items, generate/reopen Digital QR Code
// Stickers, view finder scan alerts, edit/mark lost, or start a Lost report.
// -----------------------------------------------------------------------

const express = require('express');
const router = express.Router();
const belongingModel = require('../models/belongingModel');
const categoryModel = require('../models/categoryModel');
const reportModel = require('../models/reportModel');
const validate = require('../middleware/validate');
const upload = require('../middleware/upload');
const { requireIdentity } = require('../middleware/identity');
const qr = require('../lib/qr');

function validateBelongingFields(body, categories) {
  const errors = {};
  const values = {};

  const titleResult = validate.compose(
    validate.required('Item name'),
    validate.minLen(2, 'Item name'),
    validate.maxLen(120, 'Item name')
  )(body.title);
  values.title = titleResult.value;
  if (!titleResult.ok) errors.title = titleResult.error;

  const categoryResult = validate.isInt({ min: 1 }, 'Category')(body.category_id);
  values.category_id = categoryResult.value;
  const pickedCategory = (categories || []).find((c) => c.id === categoryResult.value);
  if (!categoryResult.ok || !pickedCategory) {
    errors.category_id = 'Please choose a category.';
  }

  values.category_other = '';
  if (pickedCategory && pickedCategory.is_other) {
    const otherResult = validate.compose(
      validate.required('Item type'),
      validate.minLen(2, 'Item type'),
      validate.maxLen(60, 'Item type')
    )(body.category_other);
    values.category_other = otherResult.value;
    if (!otherResult.ok) {
      errors.category_other = 'Please specify what kind of item it is (2 to 60 characters).';
    }
  }

  const brandResult = validate.optional(validate.maxLen(120, 'Brand or model'))(body.brand_model);
  values.brand_model = brandResult.value;
  if (!brandResult.ok) errors.brand_model = brandResult.error;

  const serialResult = validate.optional(validate.maxLen(160, 'Serial or identifying mark'))(body.serial_or_mark);
  values.serial_or_mark = serialResult.value;
  if (!serialResult.ok) errors.serial_or_mark = serialResult.error;

  const noteResult = validate.optional(validate.maxLen(500, 'Sticker message'))(body.public_note);
  values.public_note = noteResult.value;
  if (!noteResult.ok) errors.public_note = noteResult.error;

  values.show_photo_public = body.show_photo_public === '1' || body.show_photo_public === 'on';

  return {
    values,
    errors,
    ok: Object.keys(errors).length === 0,
  };
}

// GET /belongings — Personal Belongings Vault
router.get('/', requireIdentity, async (req, res, next) => {
  try {
    const [belongings, reports] = await Promise.all([
      belongingModel.listByUser(req.identity.userId),
      reportModel.findByUser(req.identity.userId),
    ]);

    const unclaimedReports = (reports || []).filter(
      (r) => r.status === 'open' || r.status === 'matched'
    );

    const openStickerCode = qr.normalizeCode(req.query.sticker);
    let autoSticker = null;
    if (openStickerCode) {
      const b = belongings.find((item) => item.tag_code === openStickerCode);
      if (b) {
        autoSticker = { code: b.tag_code, title: b.title, kind: 'belonging' };
      } else {
        const r = unclaimedReports.find((rep) => rep.reference_no === openStickerCode);
        if (r) autoSticker = { code: r.reference_no, title: r.title, kind: r.kind };
      }
    }

    res.render('belongings/index', {
      title: 'Belongings Vault',
      belongings,
      unclaimedReports,
      autoSticker,
    });
  } catch (err) {
    next(err);
  }
});

// GET /belongings/new — Register Belonging form
router.get('/new', requireIdentity, async (req, res, next) => {
  try {
    const categories = await categoryModel.list();
    res.render('belongings/new', {
      title: 'Register Belonging',
      categories,
      values: { show_photo_public: false },
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /belongings — Create a registered belonging & generate QR sticker
router.post('/', requireIdentity, upload.parsePhoto, async (req, res, next) => {
  try {
    const categories = await categoryModel.list();
    const { values, errors, ok: fieldsOk } = validateBelongingFields(req.body, categories);
    let ok = fieldsOk;

    const photoErr = upload.checkPhoto(req);
    if (photoErr) {
      errors.photo = photoErr;
      ok = false;
    }

    if (!ok) {
      return res.status(422).render('belongings/new', {
        title: 'Register Belonging',
        categories,
        values,
        errors,
      });
    }

    const photoUrl = upload.hasPhoto(req) ? await upload.savePhoto(req.file) : null;
    const created = await belongingModel.create({
      user_id: req.identity.userId,
      title: values.title,
      category_id: values.category_id,
      category_other: values.category_other,
      brand_model: values.brand_model,
      serial_or_mark: values.serial_or_mark,
      public_note: values.public_note,
      photo_url: photoUrl,
      show_photo_public: values.show_photo_public,
    });

    const msg = encodeURIComponent(
      'Belonging registered! Print or save your Digital QR Code Sticker below.'
    );
    return res.redirect(
      303,
      '/belongings/' + encodeURIComponent(created.tag_code) + '?sticker=1&flash=yay:' + msg
    );
  } catch (err) {
    next(err);
  }
});

// GET /belongings/:code — Owner detail view + QR Sticker + Finder scan alerts
router.get('/:code', requireIdentity, async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    if (!code) return res.status(404).render('errors/404', { title: 'Not found' });

    const belonging = await belongingModel.findByCode(code);
    if (!belonging || belonging.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const alerts = await belongingModel.listAlerts(belonging.id);
    if (alerts.some((a) => !a.is_read)) {
      await belongingModel.markAlertsRead(belonging.id);
    }

    res.render('belongings/detail', {
      title: belonging.title + ' - ' + belonging.tag_code,
      belonging,
      alerts,
      openStickerOnLoad: req.query.sticker === '1',
    });
  } catch (err) {
    next(err);
  }
});

// GET /belongings/:code/edit
router.get('/:code/edit', requireIdentity, async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    if (!code) return res.status(404).render('errors/404', { title: 'Not found' });

    const belonging = await belongingModel.findByCode(code);
    if (!belonging || belonging.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const categories = await categoryModel.list();
    res.render('belongings/edit', {
      title: 'Edit Belonging - ' + belonging.tag_code,
      belonging,
      categories,
      values: {
        title: belonging.title,
        category_id: belonging.category_id,
        category_other: belonging.category_other || '',
        brand_model: belonging.brand_model || '',
        serial_or_mark: belonging.serial_or_mark || '',
        public_note: belonging.public_note || '',
        show_photo_public: !!belonging.show_photo_public,
      },
      errors: {},
    });
  } catch (err) {
    next(err);
  }
});

// POST /belongings/:code/edit
router.post('/:code/edit', requireIdentity, upload.parsePhoto, async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    if (!code) return res.status(404).render('errors/404', { title: 'Not found' });

    const belonging = await belongingModel.findByCode(code);
    if (!belonging || belonging.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const categories = await categoryModel.list();
    const { values, errors, ok: fieldsOk } = validateBelongingFields(req.body, categories);
    let ok = fieldsOk;

    const photoErr = upload.checkPhoto(req);
    if (photoErr) {
      errors.photo = photoErr;
      ok = false;
    }

    if (!ok) {
      return res.status(422).render('belongings/edit', {
        title: 'Edit Belonging - ' + belonging.tag_code,
        belonging,
        categories,
        values,
        errors,
      });
    }

    let nextPhoto = belonging.photo_url;
    let photoToDelete = null;
    if (upload.hasPhoto(req)) {
      nextPhoto = await upload.savePhoto(req.file);
      if (belonging.photo_url) photoToDelete = belonging.photo_url;
    } else if (req.body.remove_photo === '1' && belonging.photo_url) {
      nextPhoto = null;
      photoToDelete = belonging.photo_url;
    }

    await belongingModel.updateOwned(belonging.id, req.identity.userId, {
      ...values,
      photo_url: nextPhoto,
    });
    if (photoToDelete) await upload.removePhoto(photoToDelete);

    return res.redirect(
      303,
      '/belongings/' + encodeURIComponent(belonging.tag_code) +
        '?flash=ok:' + encodeURIComponent('Belonging details updated.')
    );
  } catch (err) {
    next(err);
  }
});

// POST /belongings/:code/status — Toggle Safe vs Marked Lost
router.post('/:code/status', requireIdentity, async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    if (!code) return res.status(404).render('errors/404', { title: 'Not found' });

    const belonging = await belongingModel.findByCode(code);
    if (!belonging || belonging.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const nextStatus = req.body.status === 'lost' ? 'lost' : 'safe';
    await belongingModel.setStatus(belonging.id, req.identity.userId, nextStatus);

    const msg = nextStatus === 'lost'
      ? 'Marked as lost. Anyone scanning the QR sticker will see that this item is missing.'
      : 'Marked as safe.';
    return res.redirect(
      303,
      '/belongings/' + encodeURIComponent(belonging.tag_code) + '?flash=ok:' + encodeURIComponent(msg)
    );
  } catch (err) {
    next(err);
  }
});

// POST /belongings/:code/delete
router.post('/:code/delete', requireIdentity, async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    if (!code) return res.status(404).render('errors/404', { title: 'Not found' });

    const belonging = await belongingModel.findByCode(code);
    if (!belonging || belonging.user_id !== req.identity.userId) {
      return res.status(404).render('errors/404', { title: 'Not found' });
    }

    const removed = await belongingModel.removeOwned(belonging.id, req.identity.userId);
    if (removed && removed.photo_url) {
      await upload.removePhoto(removed.photo_url);
    }

    return res.redirect(
      303,
      '/belongings?flash=ok:' + encodeURIComponent('Belonging removed from your vault.')
    );
  } catch (err) {
    next(err);
  }
});

module.exports = router;