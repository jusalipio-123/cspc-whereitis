// models/categoryModel.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// Category lookup table, managed by admin (FR context: "admin manages
// categories and locations"). `slug` is UNIQUE at the schema level — a
// duplicate slug throws a MySQL error 1062 from create()/update(); the
// caller (routes/admin.js) must catch that and show a friendly
// "that slug is already in use" validation message rather than letting
// the raw driver error reach the user.
// -----------------------------------------------------------------------

const { pool } = require('../db');

// list: every category, in the display order staff configured, alphabetical within the same sort_order.
async function list() {
  const [rows] = await pool.execute(
    'SELECT * FROM categories ORDER BY sort_order ASC, name ASC'
  );
  return rows;
}

// findBySlug: used by public filter URLs like /reports?category=bags.
async function findBySlug(slug) {
  const [rows] = await pool.execute('SELECT * FROM categories WHERE slug = ?', [slug]);
  return rows[0] || null;
}

// findById: used internally when a report references category_id.
async function findById(id) {
  const [rows] = await pool.execute('SELECT * FROM categories WHERE id = ?', [id]);
  return rows[0] || null;
}

// create: admin-only category creation; UNIQUE(name)/UNIQUE(slug) will throw errno 1062 on a duplicate.
async function create(data) {
  const [result] = await pool.execute(
    'INSERT INTO categories (name, slug, icon_key, sort_order) VALUES (?, ?, ?, ?)',
    [data.name, data.slug, data.icon_key || null, data.sort_order || 0]
  );
  return findById(result.insertId);
}

// update: admin-only category edit; same UNIQUE-key caveat as create().
async function update(id, data) {
  const [result] = await pool.execute(
    'UPDATE categories SET name = ?, slug = ?, icon_key = ?, sort_order = ? WHERE id = ? AND is_other = 0',
    [data.name, data.slug, data.icon_key || null, data.sort_order || 0, id]
  );
  return result.affectedRows;
}

async function usage() {
  const [reports] = await pool.execute(
    'SELECT category_id AS id, COUNT(*) AS n FROM reports GROUP BY category_id'
  );
  const [belongings] = await pool.execute(
    'SELECT category_id AS id, COUNT(*) AS n FROM belongings GROUP BY category_id'
  );
  const out = {};
  reports.forEach((row) => {
    out[row.id] = { reports: Number(row.n), belongings: 0 };
  });
  belongings.forEach((row) => {
    (out[row.id] = out[row.id] || { reports: 0, belongings: 0 }).belongings = Number(row.n);
  });
  return out;
}

async function remove(id) {
  const category = await findById(id);
  if (!category) return { ok: false, reason: 'That category no longer exists.' };
  if (category.is_other) {
    return { ok: false, reason: 'The "Other" category is a system option and cannot be deleted.' };
  }

  const counts = (await usage())[id] || { reports: 0, belongings: 0 };
  if (counts.reports || counts.belongings) {
    const uses = [];
    if (counts.reports) uses.push(counts.reports + (counts.reports === 1 ? ' report' : ' reports'));
    if (counts.belongings) uses.push(counts.belongings + (counts.belongings === 1 ? ' tagged item' : ' tagged items'));
    return { ok: false, reason: category.name + ' is used by ' + uses.join(' and ') + ' and cannot be deleted.' };
  }

  try {
    const [result] = await pool.execute(
      'DELETE FROM categories WHERE id = ? AND is_other = 0',
      [id]
    );
    return result.affectedRows
      ? { ok: true, name: category.name }
      : { ok: false, reason: 'That category no longer exists.' };
  } catch (err) {
    if (err && err.errno === 1451) {
      return { ok: false, reason: category.name + ' is still in use and cannot be deleted.' };
    }
    throw err;
  }
}

module.exports = { list, findBySlug, findById, create, update, usage, remove };