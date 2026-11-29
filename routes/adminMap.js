// routes/adminMap.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Admin-only campus map editor, mounted at /admin/map.
//
// Everything here sits behind requireAdmin, which looks the account up in
// the users table on every request: staff, teachers and students get the
// same 404 as a page that does not exist. The public Nexus map never uses
// these routes; it only reads.
//
// Writes accept JSON only and need an "X-Requested-With: fetch" header.
// A browser will not add that header to a cross-site request without a
// CORS preflight (which this app never grants), so a forged form post or
// image tag cannot change the map. app.js also rejects foreign Origins.
// -----------------------------------------------------------------------

const express = require('express');
const router = express.Router();
const { requireAdmin } = require('../middleware/roles');
const locationModel = require('../models/locationModel');

router.use(requireAdmin);

function jsonWrite(req, res, next) {
  if (req.get('X-Requested-With') !== 'fetch' || !req.is('application/json')) {
    return res.status(400).json({ ok: false, error: 'Bad request.' });
  }
  return next();
}

function fail(res, status, message) {
  return res.status(status).json({ ok: false, error: message });
}

// Where the map opens before anything has been placed. Defaults to the centre of Nabua; the
// admin pans to the campus once and the tool remembers it. Override with MAP_CENTER_LAT,
// MAP_CENTER_LNG and MAP_CENTER_ZOOM in .env if you want it to open right on the campus.
function mapStart() {
  const lat = Number(process.env.MAP_CENTER_LAT);
  const lng = Number(process.env.MAP_CENTER_LNG);
  const zoom = Number(process.env.MAP_CENTER_ZOOM);
  const ok = Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  return {
    lat: ok ? lat : 13.4078,
    lng: ok ? lng : 123.3729,
    zoom: Number.isFinite(zoom) && zoom >= 3 && zoom <= 20 ? zoom : 16,
  };
}

// GET /admin/map
router.get('/', (req, res) => {
  res.render('admin/map', { title: 'Campus map', start: mapStart() });
});

// GET /admin/map/data
router.get('/data', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, locations: await locationModel.listForMap(), start: mapStart() });
  } catch (err) {
    next(err);
  }
});

function idFrom(body) {
  const id = Number(body && body.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// POST /admin/map/placement  { id, lat, lng, outline? }
router.post('/placement', jsonWrite, async (req, res, next) => {
  try {
    const id = idFrom(req.body);
    if (!id) return fail(res, 400, 'Unknown location.');
    const loc = await locationModel.findById(id);
    if (!loc || loc.is_other) return fail(res, 404, 'Unknown location.');
    if (loc.parent_id) return fail(res, 422, 'This room uses its building\u2019s position. Place the building instead.');
    try {
      await locationModel.setPlacement(id, req.body);
    } catch (err) {
      return fail(res, 422, err.message);
    }
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// POST /admin/map/clear  { id }
router.post('/clear', jsonWrite, async (req, res, next) => {
  try {
    const id = idFrom(req.body);
    if (!id) return fail(res, 400, 'Unknown location.');
    await locationModel.clearPlacement(id);
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// POST /admin/map/parent  { id, parent_id|null }
router.post('/parent', jsonWrite, async (req, res, next) => {
  try {
    const id = idFrom(req.body);
    if (!id) return fail(res, 400, 'Unknown location.');
    const loc = await locationModel.findById(id);
    if (!loc || loc.is_other) return fail(res, 404, 'Unknown location.');
    try {
      await locationModel.setParent(id, req.body.parent_id === undefined ? null : req.body.parent_id);
    } catch (err) {
      return fail(res, 422, err.message);
    }
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

// POST /admin/map/update  { id, name, zone, is_public }
router.post('/update', jsonWrite, async (req, res, next) => {
  try {
    const id = idFrom(req.body);
    if (!id) return fail(res, 400, 'Unknown location.');
    const loc = await locationModel.findById(id);
    if (!loc || loc.is_other) return fail(res, 404, 'This system location cannot be edited.');

    const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
    const zone = String(req.body.zone || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 120) return fail(res, 422, 'Name must be 2 to 120 characters.');
    if (zone.length > 60) return fail(res, 422, 'Zone must be 60 characters or fewer.');

    try {
      await locationModel.update(id, { name, zone, is_public: req.body.is_public === true });
    } catch (err) {
      if (err.errno === 1062) return fail(res, 422, 'That location name is already in use.');
      throw err;
    }
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
