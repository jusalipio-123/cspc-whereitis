// models/locationModel.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Location lookup table, managed by admin. Every query uses ? placeholders.
// -----------------------------------------------------------------------

const { pool } = require('../db');

// list: every location grouped by zone for admin/staff screens.
async function list() {
  const [rows] = await pool.execute(
    'SELECT * FROM locations ORDER BY is_other ASC, zone ASC, name ASC'
  );
  return rows;
}

// listPublic: only locations students should see in the report-a-lost/found-item dropdown, hiding internal-only holding spots.
async function listPublic() {
  const [rows] = await pool.execute(
    'SELECT * FROM locations WHERE is_public = 1 ORDER BY is_other ASC, zone ASC, name ASC'
  );
  return rows;
}

// findBySlug: locations have no slug column in the schema, but the public filter UI may still pass a name-derived slug; kept for interface symmetry with categoryModel and resolved via a name match.
async function findBySlug(slug) {
  const [rows] = await pool.execute(
    'SELECT * FROM locations WHERE LOWER(REPLACE(name, " ", "-")) = ?',
    [slug]
  );
  return rows[0] || null;
}

// findById: used internally when a report references location_id.
async function findById(id) {
  const [rows] = await pool.execute('SELECT * FROM locations WHERE id = ?', [id]);
  return rows[0] || null;
}

// create: admin-only location creation; UNIQUE(name) will throw errno 1062 on a duplicate.
async function create(data) {
  const [result] = await pool.execute(
    'INSERT INTO locations (name, zone, is_public) VALUES (?, ?, ?)',
    [data.name, data.zone || null, data.is_public === false ? 0 : 1]
  );
  return findById(result.insertId);
}

// ---------------------------------------------------------------------
// Campus map support (Nexus). A "place" is a location that carries a pin
// (lat/lng) and optionally a roof outline; rooms point at it via parent_id.
// ---------------------------------------------------------------------

function parseOutline(text) {
  if (!text) return null;
  try {
    const pts = JSON.parse(text);
    return Array.isArray(pts) && pts.length >= 3 ? pts : null;
  } catch (e) {
    return null;
  }
}

// Validates and normalises a pin and/or outline from the admin tool.
// Returns { lat, lng, outline } (outline as JSON text or null) or throws Error with a user-safe message.
function cleanPlacement(input) {
  const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  let outline = null;
  if (input.outline) {
    const pts = Array.isArray(input.outline) ? input.outline : [];
    if (pts.length < 3 || pts.length > 60) throw new Error('An outline needs 3 to 60 corner points.');
    outline = pts.map((p) => {
      const la = num(p && p[0]);
      const ln = num(p && p[1]);
      if (!(la >= -90 && la <= 90 && ln >= -180 && ln <= 180)) throw new Error('Outline contains an invalid point.');
      return [Number(la.toFixed(6)), Number(ln.toFixed(6))];
    });
  }
  let lat = num(input.lat);
  let lng = num(input.lng);
  if (outline && (Number.isNaN(lat) || Number.isNaN(lng))) {
    // Pin defaults to the middle of the roof outline.
    lat = outline.reduce((a, p) => a + p[0], 0) / outline.length;
    lng = outline.reduce((a, p) => a + p[1], 0) / outline.length;
  }
  if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) throw new Error('Pick a point on the map first.');
  return {
    lat: Number(lat.toFixed(6)),
    lng: Number(lng.toFixed(6)),
    outline: outline ? JSON.stringify(outline) : null,
  };
}

// setPlacement: save a pin / outline for one location.
async function setPlacement(id, input) {
  const p = cleanPlacement(input);
  const [result] = await pool.execute(
    'UPDATE locations SET lat = ?, lng = ?, outline = ? WHERE id = ? AND is_other = 0',
    [p.lat, p.lng, p.outline, id]
  );
  return result.affectedRows > 0;
}

// clearPlacement: remove the pin and outline again.
async function clearPlacement(id) {
  const [result] = await pool.execute(
    'UPDATE locations SET lat = NULL, lng = NULL, outline = NULL WHERE id = ?',
    [id]
  );
  return result.affectedRows > 0;
}

// setParent: put a room under a building (or pass null to make it stand alone).
// Depth is kept at one level: a building cannot have a parent, and a room cannot be a parent.
async function setParent(id, parentId) {
  if (parentId === null || parentId === undefined || parentId === '') {
    const [r] = await pool.execute('UPDATE locations SET parent_id = NULL WHERE id = ?', [id]);
    return r.affectedRows > 0;
  }
  const pid = Number(parentId);
  if (!Number.isInteger(pid) || pid === Number(id)) throw new Error('A location cannot be placed inside itself.');
  const parent = await findById(pid);
  if (!parent || parent.is_other) throw new Error('That building does not exist.');
  if (parent.parent_id) throw new Error('Pick the building itself, not a room inside one.');
  const [[kids]] = await pool.execute('SELECT COUNT(*) AS n FROM locations WHERE parent_id = ?', [id]);
  if (kids.n > 0) throw new Error('This location already has rooms under it, so it cannot go inside another one.');
  const [r] = await pool.execute('UPDATE locations SET parent_id = ? WHERE id = ?', [pid, id]);
  return r.affectedRows > 0;
}

// mapPlaces: every public location folded into "places" for the map. A place is a top-level
// location (parent_id NULL); its rooms are listed under it. Unplaced ones (no lat/lng yet) are
// still returned, flagged placed:false, so the page can list them instead of losing them.
async function mapPlaces() {
  const rows = await listPublic();
  const places = new Map();
  rows.filter((r) => !r.parent_id && !r.is_other).forEach((r) => {
    places.set(r.id, {
      id: r.id,
      name: r.name,
      zone: r.zone,
      lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
      lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
      outline: parseOutline(r.outline),
      placed: r.lat !== null && r.lat !== undefined && r.lng !== null && r.lng !== undefined,
      rooms: [],
    });
  });
  rows.filter((r) => r.parent_id && places.has(r.parent_id)).forEach((r) => {
    places.get(r.parent_id).rooms.push({ id: r.id, name: r.name });
  });
  return [...places.values()];
}

// listForMap: every location (public or not) for the admin map tool, with the map columns decoded.
async function listForMap() {
  const [rows] = await pool.execute(
    'SELECT id, name, zone, is_public, is_other, parent_id, lat, lng, outline FROM locations ORDER BY is_other ASC, zone ASC, name ASC'
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    zone: r.zone,
    is_public: !!r.is_public,
    is_other: !!r.is_other,
    parent_id: r.parent_id || null,
    lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
    lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
    outline: parseOutline(r.outline),
  }));
}

// update: admin edit of name / zone / visibility. UNIQUE(name) throws errno 1062 on a duplicate.
// The "Other (please specify)" row is a system row and is never edited here.
async function update(id, data) {
  const [result] = await pool.execute(
    'UPDATE locations SET name = ?, zone = ?, is_public = ? WHERE id = ? AND is_other = 0',
    [data.name, data.zone || null, data.is_public ? 1 : 0, id]
  );
  return result.affectedRows > 0;
}

// setVisibility: show / hide a location on public forms, the Nexus radar and the Nexus map.
async function setVisibility(id, isPublic) {
  const [result] = await pool.execute(
    'UPDATE locations SET is_public = ? WHERE id = ? AND is_other = 0',
    [isPublic ? 1 : 0, id]
  );
  return result.affectedRows > 0;
}

// usage: how many reports and rooms each location has, so the admin list can say what is safe to delete.
async function usage() {
  const [reports] = await pool.execute('SELECT location_id AS id, COUNT(*) AS n FROM reports GROUP BY location_id');
  const [rooms] = await pool.execute('SELECT parent_id AS id, COUNT(*) AS n FROM locations WHERE parent_id IS NOT NULL GROUP BY parent_id');
  const out = {};
  reports.forEach((r) => { out[r.id] = { reports: Number(r.n), rooms: 0 }; });
  rooms.forEach((r) => { (out[r.id] = out[r.id] || { reports: 0, rooms: 0 }).rooms = Number(r.n); });
  return out;
}

// remove: delete a location only when nothing depends on it. Reports keep their location for good
// (the schema uses ON DELETE RESTRICT), the "Other" row is a system row, and a building must lose its rooms first.
// Returns { ok: true } or { ok: false, reason }.
async function remove(id) {
  const loc = await findById(id);
  if (!loc) return { ok: false, reason: 'That location no longer exists.' };
  if (loc.is_other) return { ok: false, reason: 'The "Other" location is a system option and cannot be deleted.' };
  const u = (await usage())[id] || { reports: 0, rooms: 0 };
  if (u.reports > 0) {
    return { ok: false, reason: loc.name + ' is used by ' + u.reports + (u.reports === 1 ? ' report' : ' reports') + ' and cannot be deleted. Set it to staff-only instead to hide it from the forms.' };
  }
  if (u.rooms > 0) {
    return { ok: false, reason: loc.name + ' still has ' + u.rooms + (u.rooms === 1 ? ' room' : ' rooms') + ' inside it. Delete or move them first.' };
  }
  try {
    const [r] = await pool.execute('DELETE FROM locations WHERE id = ? AND is_other = 0', [id]);
    return r.affectedRows > 0 ? { ok: true, name: loc.name } : { ok: false, reason: 'That location no longer exists.' };
  } catch (err) {
    if (err.errno === 1451) return { ok: false, reason: loc.name + ' is still in use and cannot be deleted.' };
    throw err;
  }
}

module.exports = {
  list, listPublic, usage, remove, findBySlug, findById, create,
  setPlacement, clearPlacement, setParent, mapPlaces, parseOutline,
  listForMap, update, setVisibility,
};