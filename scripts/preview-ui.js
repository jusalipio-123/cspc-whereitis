// scripts/preview-ui.js
// Renders the real EJS templates with sample data so you can look at the UI
// without MySQL. Not used in production. Bind 0.0.0.0 for the Arena preview.

process.env.TZ = 'Asia/Manila';
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const express = require('express');
const path = require('path');
const phTime = require('../lib/time');
const matching = require('../lib/matching');
const qr = require('../lib/qr');

const root = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(root, 'views'));
app.locals.icons = require('../views/partials/icons.js');
app.locals.googleClientId = '';
app.locals.fmtDate = phTime.fmtDate;
app.locals.fmtDateTime = phTime.fmtDateTime;
app.locals.phParts = phTime.parts;
app.locals.todayISO = phTime.todayISO;
app.locals.isoDate = phTime.isoDate;

app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(express.static(path.join(root, 'public')));
app.get('/js/vendor/jsQR.js', (req, res) => {
  res.sendFile(path.join(root, 'node_modules/jsqr/dist/jsQR.js'));
});

const demoUser = {
  userId: 101,
  studentNo: '2024-00123',
  fullName: 'Maria Santos',
  role: 'user',
};

app.use((req, res, next) => {
 const useAuth = req.path.startsWith('/belongings') || req.path.startsWith('/my-reports') || req.query.demo === '1';
  req.identity = useAuth ? demoUser : null;
  res.locals.identity = req.identity;
  res.locals.profileName = req.identity ? demoUser.fullName : '';
  res.locals.profileAvatar = '';
  res.locals.currentPath = req.originalUrl;
 res.locals.flash = req.query.flash ? (() => {
    const raw = String(req.query.flash);
    const i = raw.indexOf(':');
    return i === -1 ? { type: 'info', message: raw } : { type: raw.slice(0, i), message: raw.slice(i + 1) };
  })() : null;
  res.locals.unreadCount = req.identity ? 1 : 0;
  
  next();
});

const now = new Date();
function daysAgo(n) {
  const d = new Date(now);
  d.setDate(d.getDate() - n);
  return d;
}

const categories = [
   { id: 1, name: 'Bags', slug: 'bags', is_other: 0 },
  { id: 2, name: 'Gadgets', slug: 'gadgets', is_other: 0 },
  { id: 3, name: 'IDs & Cards', slug: 'ids-cards', is_other: 0 },
  { id: 4, name: 'Umbrellas & Raincoats', slug: 'umbrellas', is_other: 0 },
  { id: 5, name: 'Bottles, Tumblers & Lunch Boxes', slug: 'bottles', is_other: 0 },
  { id: 6, name: 'Other (please specify)', slug: 'other', is_other: 1 },
];

const locations = [
  { id: 2, name: 'CCS - 2nd Floor Hallway', zone: 'College of Computer Studies' },
  { id: 3, name: 'Library', zone: 'Academic' },
  { id: 4, name: 'Gymnasium', zone: 'Sports' },
  { id: 5, name: 'Canteen / Food Court', zone: 'Amenities' },
  { id: 6, name: 'Main Gate', zone: 'Entrance & Grounds' },
];

const reports = [
  {
    id: 1, user_id: 101, reporter_name: 'Maria Santos', reference_no: 'LF-2026-0001', kind: 'lost', status: 'open',
    title: 'Black Nike umbrella',
    description: 'Black Nike folding umbrella left near the CCS 2nd floor hallway after rain.',
    category_id: 4, category_name: 'Umbrellas & Raincoats',
    location_id: 2, location_name: 'CCS - 2nd Floor Hallway',
    occurred_on: daysAgo(1), created_at: daysAgo(1), photo_url: null, tags: [], days_held: 1,
  },
  {
    id: 2, user_id: 102, reporter_name: 'Juan Dela Cruz', reference_no: 'LF-2026-0002', kind: 'found', status: 'open',
    title: 'Blue ID lace with CSPC card',
    description: 'Found a student ID in a blue lace near the library entrance.',
    category_id: 3, category_name: 'IDs & Cards',
    location_id: 3, location_name: 'Library',
    occurred_on: daysAgo(2), created_at: daysAgo(2), photo_url: null, tags: [], days_held: 2,
  },
  {
     id: 3, user_id: 103, reporter_name: 'Ana Reyes', reference_no: 'LF-2026-0003', kind: 'found', status: 'open',
    title: 'Black folding umbrella',
    description: 'Black umbrella with a Nike swoosh, turned in at CCS faculty room.',
    category_id: 4, category_name: 'Umbrellas & Raincoats',
    location_id: 2, location_name: 'CCS - 2nd Floor Hallway',
    occurred_on: daysAgo(1), created_at: daysAgo(1), photo_url: null, tags: [], days_held: 1,
  },
  {
     id: 4, user_id: 101, reporter_name: 'Maria Santos', reference_no: 'LF-2026-0004', kind: 'lost', status: 'open',
   title: 'Stainless tumbler with CCS sticker',
    description: 'Silver tumbler left at the canteen. Has a College of Computer Studies sticker.',
    category_id: 5, category_name: 'Bottles, Tumblers & Lunch Boxes',
    location_id: 5, location_name: 'Canteen / Food Court',
    occurred_on: daysAgo(4), created_at: daysAgo(3), photo_url: null, tags: [], days_held: 4,
  },
  {
    id: 5, user_id: 104, reporter_name: 'Carl Mendoza', reference_no: 'LF-2026-0005', kind: 'found', status: 'matched',
   title: 'Wireless earbuds case',
    description: 'White earbuds charging case found at the gym bleachers.',
    category_id: 2, category_name: 'Gadgets',
    location_id: 4, location_name: 'Gymnasium',
    occurred_on: daysAgo(6), created_at: daysAgo(5), photo_url: null, tags: [], days_held: 6,
  },
  {
      id: 6, user_id: 101, reporter_name: 'Maria Santos', reference_no: 'LF-2026-0006', kind: 'lost', status: 'returned',
       title: 'Maroon tote bag',
    description: 'Canvas tote returned to the owner at the main gate.',
    category_id: 1, category_name: 'Bags',
    location_id: 6, location_name: 'Main Gate',
    occurred_on: daysAgo(12), created_at: daysAgo(12), returned_at: daysAgo(2),
    photo_url: null, tags: [], days_held: 12,
  },
];
const sampleBelongings = [
  {
    id: 1,
    user_id: 101,
    tag_code: 'CSPC-LF-2026-5T3D8',
    title: 'Tablet',
    category_id: 2,
    category_name: 'Gadgets',
    brand_model: 'iPad Air (Space Gray)',
    serial_or_mark: 'DLX98234-CSPC',
    public_note: 'Please turn in to CCS Dean\'s Office or message me here — thank you!',
    photo_url: null,
    show_photo_public: 0,
    status: 'safe',
    linked_report_ref: null,
    unread_alerts: 1,
    created_at: daysAgo(3),
  },
  {
    id: 2,
    user_id: 101,
    tag_code: 'CSPC-LF-2026-8K4M2',
    title: 'Aquaflask 40oz Cobalt',
    category_id: 5,
    category_name: 'Bottles, Tumblers & Lunch Boxes',
    brand_model: 'Aquaflask Insulated Cobalt Blue',
    serial_or_mark: 'Scratched base with CCS sticker',
    public_note: 'Left anywhere near Library or Canteen? Message me via WhereITis!',
    photo_url: null,
    show_photo_public: 0,
    status: 'lost',
    linked_report_ref: 'LF-2026-0004',
    unread_alerts: 0,
    created_at: daysAgo(8),
  },
];

const sampleAlerts = [
  {
    id: 1,
    belonging_id: 1,
    finder_name: 'Mark Villanueva',
    finder_contact: 'Library counter',
    found_location: 'Main Library 2nd Floor',
    message: 'Hi! Saw this tablet left near the study tables by the window. Turned it over to the Library desk.',
    is_read: 0,
    created_at: daysAgo(0),
  },
];

const zones = [
  { zone: 'College of Computer Studies', lost: 1, found: 1, locations: [{ id: 2, name: 'CCS - 2nd Floor Hallway', lost: 1, found: 1 }] },
  { zone: 'Academic', lost: 0, found: 1, locations: [{ id: 3, name: 'Library', lost: 0, found: 1 }] },
  { zone: 'Sports', lost: 0, found: 1, locations: [{ id: 4, name: 'Gymnasium', lost: 0, found: 1 }] },
  { zone: 'Amenities', lost: 1, found: 0, locations: [{ id: 5, name: 'Canteen / Food Court', lost: 1, found: 0 }] },
  { zone: 'Entrance & Grounds', lost: 0, found: 0, locations: [{ id: 6, name: 'Main Gate', lost: 0, found: 0 }] },
];

function publicReport(row) {
  return {
    reference_no: row.reference_no,
    title: row.title,
    kind: row.kind,
    status: row.status,
    category_name: row.category_name,
    location_name: row.location_name,
    occurred_on: row.occurred_on,
    photo_url: row.photo_url,
    created_at: row.created_at,
  };
}

app.get('/', (req, res) => {
  res.render('home', {
    title: 'CSPC WhereITis - Lost & Found',
    counts: { openLost: 2, openFound: 3, returnedThisMonth: 1, agingOver60: 0 },
    latestReports: reports.filter((r) => r.status !== 'returned'),
    recentlyReturned: reports.filter((r) => r.status === 'returned'),
    categories,
  });
});

app.get('/nexus', (req, res) => {
  res.render('nexus/index', {
    title: 'Nexus',
    description: 'CSPC WhereITis Nexus — campus radar, match scanner, and live pulse.',
    zones,
    latest: reports.slice(0, 6),
    categories,
    locations,
    counts: { open: 4, matched: 1, claimed: 0, returned: 1, openLost: 2, openFound: 3 },
    scannedAt: phTime.fmtDateTime(now),
  });
});

app.get('/api/nexus/suggest', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json({ ok: true, items: [] });
  const items = reports.filter((r) => (r.title + ' ' + r.description).toLowerCase().includes(q)).slice(0, 6)
    .map((r) => ({ reference_no: r.reference_no, title: r.title, kind: r.kind, status: r.status, location_name: r.location_name }));
  res.json({ ok: true, items });
});

app.get('/api/nexus/pulse', (req, res) => {
  res.json({ ok: true, generated_at: new Date().toISOString(), items: reports.map(publicReport) });
});

app.get('/api/nexus/radar', (req, res) => {
  res.json({ ok: true, zones });
});

app.post('/api/nexus/scan', (req, res) => {
  const q = String((req.body && req.body.q) || '').trim();
  if (q.length < 3) return res.status(400).json({ error: 'Describe the item in at least 3 characters.' });
  const kind = req.body.kind === 'lost' || req.body.kind === 'found' ? req.body.kind : null;
  const probe = {
    title: q, description: q, kind,
    category_id: Number.parseInt(req.body.category_id, 10) || null,
    location_id: Number.parseInt(req.body.location_id, 10) || null,
    occurred_on: new Date(),
  };
  const matches = reports
    .filter((row) => row.status !== 'returned' && (!kind || row.kind !== kind))
    .map((row) => {
      const { score, reasons } = matching.scanProbe(probe, row);
      return { report: publicReport(row), score, reasons };
    })
    .filter((entry) => entry.score >= 15 && entry.reasons.length)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
  res.json({ ok: true, query: q, corpus: reports.length, matches });
});
// Belongings Vault preview routes
app.get('/belongings', (req, res) => {
  const unclaimedReports = reports.filter((r) => r.user_id === 101 && (r.status === 'open' || r.status === 'matched'));
  const openStickerCode = qr.normalizeCode(req.query.sticker);
  let autoSticker = null;
  if (openStickerCode) {
    const b = sampleBelongings.find((i) => i.tag_code === openStickerCode);
    if (b) autoSticker = { code: b.tag_code, title: b.title };
  }
  res.render('belongings/index', {
    title: 'Belongings Vault',
    belongings: sampleBelongings,
    unclaimedReports,
    autoSticker,
  });
});

app.get('/belongings/new', (req, res) => {
  res.render('belongings/new', {
    title: 'Register Belonging',
    categories,
    values: { show_photo_public: false },
    errors: {},
  });
});

app.post('/belongings', (req, res) => {
  const title = String(req.body.title || '').trim();
  const catId = Number.parseInt(req.body.category_id, 10);
  const cat = categories.find((c) => c.id === catId);
  const errors = {};
  if (title.length < 2) errors.title = 'Item name must be at least 2 characters.';
  if (!cat) errors.category_id = 'Please choose a category.';
  if (Object.keys(errors).length) {
    return res.status(422).render('belongings/new', {
      title: 'Register Belonging',
      categories,
      values: req.body,
      errors,
    });
  }
  const code = qr.generateTagCode();
  sampleBelongings.unshift({
    id: sampleBelongings.length + 1,
    user_id: 101,
    tag_code: code,
    title,
    category_id: cat.id,
    category_name: cat.is_other && req.body.category_other ? 'Other: ' + req.body.category_other : cat.name,
    brand_model: req.body.brand_model || null,
    serial_or_mark: req.body.serial_or_mark || null,
    public_note: req.body.public_note || null,
    photo_url: null,
    show_photo_public: 0,
    status: 'safe',
    linked_report_ref: null,
    unread_alerts: 0,
    created_at: new Date(),
  });
  res.redirect(303, '/belongings/' + encodeURIComponent(code) + '?sticker=1&flash=yay:Belonging%20registered!');
});

app.get('/belongings/:code', (req, res) => {
  const code = qr.normalizeCode(req.params.code);
  const belonging = sampleBelongings.find((b) => b.tag_code === code);
  if (!belonging) return res.status(404).render('errors/404', { title: 'Not found' });
  const alerts = sampleAlerts.filter((a) => a.belonging_id === belonging.id);
  res.render('belongings/detail', {
    title: belonging.title + ' - ' + belonging.tag_code,
    belonging,
    alerts,
    openStickerOnLoad: req.query.sticker === '1',
  });
});

app.get('/belongings/:code/edit', (req, res) => {
  const code = qr.normalizeCode(req.params.code);
  const belonging = sampleBelongings.find((b) => b.tag_code === code);
  if (!belonging) return res.status(404).render('errors/404', { title: 'Not found' });
  res.render('belongings/edit', {
    title: 'Edit Belonging - ' + belonging.tag_code,
    belonging,
    categories,
    values: belonging,
    errors: {},
  });
});

app.post('/belongings/:code/status', (req, res) => {
  const code = qr.normalizeCode(req.params.code);
  const belonging = sampleBelongings.find((b) => b.tag_code === code);
  if (!belonging) return res.status(404).render('errors/404', { title: 'Not found' });
  belonging.status = req.body.status === 'lost' ? 'lost' : 'safe';
  res.redirect(303, '/belongings/' + encodeURIComponent(code));
});

// QR endpoints in preview mode
app.get('/qr/scan', (req, res) => {
  res.render('qr/scan', { title: 'Scan QR Code' });
});

app.get('/qr/:code/image.svg', async (req, res, next) => {
  try {
    const code = qr.normalizeCode(req.params.code);
    if (!code) return res.status(404).type('text/plain').send('Invalid code');
    const svg = await qr.toSvg(qr.qrTargetUrl(req, code));
    res.set('Content-Type', 'image/svg+xml; charset=utf-8');
    res.send(svg);
  } catch (err) {
    next(err);
  }
});

app.get('/qr/:code/sticker', (req, res) => {
  const code = qr.normalizeCode(req.params.code);
  const b = sampleBelongings.find((i) => i.tag_code === code);
  const r = reports.find((i) => i.reference_no === code);
  if (!b && !r) return res.status(404).render('qr/notFound', { title: 'Not found', code: req.params.code });
  res.render('qr/sticker', {
    title: 'QR Sticker - ' + code,
    code,
    itemTitle: b ? b.title : r.title,
    itemKind: b ? 'belonging' : r.kind,
    backHref: b ? '/belongings/' + code : '/reports/' + code,
  });
});

app.get('/qr/:code/print', (req, res) => {
  const code = qr.normalizeCode(req.params.code);
  const b = sampleBelongings.find((i) => i.tag_code === code);
  const r = reports.find((i) => i.reference_no === code);
  if (!b && !r) return res.status(404).render('qr/notFound', { title: 'Not found', code: req.params.code });
  res.render('qr/print', {
    title: 'Print QR Sticker - ' + code,
    code,
    itemTitle: b ? b.title : r.title,
    itemKind: b ? 'belonging' : r.kind,
    targetUrl: qr.qrTargetUrl(req, code),
  });
});

app.get('/qr/:code', (req, res) => {
  const code = qr.normalizeCode(req.params.code);
  const b = sampleBelongings.find((i) => i.tag_code === code);
  if (b) {
    return res.render('qr/belongingScan', {
      title: b.title + ' - QR Sticker',
      item: b,
      isOwner: req.query.as === 'owner',
      sent: req.query.sent === '1',
      formToken: 'preview',
      values: {},
      errors: {},
    });
  }
  const r = reports.find((i) => i.reference_no === code || (code && code.startsWith('CSPC-') && i.reference_no === code.slice(5)));
  if (r) return res.redirect(303, '/reports/' + r.reference_no);
  return res.status(404).render('qr/notFound', { title: 'Not found', code: req.params.code });
});

app.post('/qr/:code/message', (req, res) => {
  const code = qr.normalizeCode(req.params.code);
  const b = sampleBelongings.find((i) => i.tag_code === code);
  if (!b) return res.status(404).render('qr/notFound', { title: 'Not found', code: req.params.code });
  const msg = String(req.body.message || '').trim();
  if (msg.length < 5) {
    return res.status(422).render('qr/belongingScan', {
      title: b.title + ' - QR Sticker',
      item: b,
      isOwner: false,
      sent: false,
      formToken: 'preview',
      values: req.body,
      errors: { message: 'Message must be at least 5 characters.' },
    });
  }
  sampleAlerts.unshift({
    id: sampleAlerts.length + 1,
    belonging_id: b.id,
    finder_name: req.body.finder_name || 'Campus finder',
    finder_contact: req.body.finder_contact || null,
    found_location: req.body.found_location || null,
    message: msg,
    is_read: 0,
    created_at: new Date(),
  });
  res.redirect(303, '/qr/' + encodeURIComponent(b.tag_code) + '?sent=1&flash=yay:Message%20sent!');
});

app.get('/my-reports', (req, res) => {
  res.render('myReports/index', {
    title: 'My Reports',
    reports: reports.filter((r) => r.user_id === 101),
    claims: [],
    incomingClaims: [],
    bookmarks: [],
    belongings: sampleBelongings,
    identity: demoUser,
  });
});

app.get('/help', (req, res) => res.render('pages/help', { title: 'User guide' }));
app.get('/about', (req, res) => res.render('pages/about', { title: 'About' }));
app.get('/privacy', (req, res) => res.render('pages/privacy', { title: 'Privacy Notice' }));
app.get('/terms', (req, res) => res.render('pages/terms', { title: 'Terms of Use' }));
app.get('/cookies', (req, res) => res.render('pages/cookies', { title: 'Cookie Notice' }));
app.get('/accessibility', (req, res) => res.render('pages/accessibility', { title: 'Accessibility Statement' }));
app.get('/reports/new', (req, res) => {
  const fromCode = qr.normalizeCode(req.query.from_belonging);
  const b = fromCode ? sampleBelongings.find((i) => i.tag_code === fromCode) : null;
  const values = {
    kind: req.query.kind === 'found' ? 'found' : req.query.kind === 'lost' ? 'lost' : '',
    category_id: b ? String(b.category_id) : (req.query.category_id || ''),
    location_id: req.query.location_id || '',
    title: b ? b.title : '',
    description: b ? ((b.brand_model ? 'Brand/Model: ' + b.brand_model + '. ' : '') + (b.public_note || '') + ' Registered QR sticker code: ' + b.tag_code + '.').trim() : '',
    from_belonging: b ? b.tag_code : '',
  };
  res.render('reports/new', {
    title: 'Report an item',
    categories,
    locations,
    allTags: [],
    selectedTagIds: [],
    values,
    errors: {},
    identity: demoUser,
  });
});

app.get('/sign-in', (req, res) => {
  res.redirect(303, '/my-reports?flash=ok:Signed%20in%20as%20demo%20student%20(preview)');
});

app.get('/reports/:reference/print', (req, res) => {
  const report = reports.find((r) => r.reference_no === req.params.reference);
  if (!report) return res.status(404).render('errors/404', { title: 'Not found' });
  res.render('reports/print', { title: 'Receipt ' + report.reference_no, report });
});

app.get('/reports/:reference', (req, res) => {
  const report = reports.find((r) => r.reference_no === req.params.reference);
  if (!report) return res.status(404).render('errors/404', { title: 'Not found' });
  res.render('reports/detail', {
    title: report.title + ' - ' + report.reference_no,
    report,
    comments: [],
    possibleMatches: [],
    bookmarked: false,
  });
});

app.get('/reports', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const rows = reports.filter((r) => !q || (r.title + ' ' + r.description).toLowerCase().includes(q));
  res.render('home', {
    title: 'Reports (preview)',
    counts: { openLost: 2, openFound: 3, returnedThisMonth: 1, agingOver60: 0 },
    latestReports: rows,
    recentlyReturned: [],
    categories,
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok', mode: 'ui-preview', note: 'Sample data only — MySQL is not connected.' });
});

app.use((req, res) => {
  if (String(req.originalUrl || '').startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.status(404).render('errors/404', { title: 'Not found' });
});

app.listen(PORT, HOST, () => {
  console.log(`UI preview (sample data) on http://${HOST}:${PORT}`);
});
