// scripts/test-qr.js
// Unit, QR round-trip encode/decode, security header, and mocked-DB
// integration tests for the QR Stickers and Register Belonging feature.
// Run: PROCESS_SECRET=... node scripts/test-qr.js

process.env.PROCESS_SECRET =
  process.env.PROCESS_SECRET || 'test-secret-key-at-least-32-chars-long-123456';

const assert = require('assert');
const QRCode = require('qrcode');
const jsQR = require('jsqr');
const db = require('../db');
const hmac = require('../lib/hmac');
const qr = require('../lib/qr');
const belongingModel = require('../models/belongingModel');

async function run() {
  // 1. Tag code generation
  const codes = new Set();
  for (let i = 0; i < 100; i++) {
    const c = qr.generateTagCode();
    assert.match(c, /^CSPC-LF-\d{4}-[2-9A-HJ-NP-Z]{5}$/, 'Invalid tag code: ' + c);
    codes.add(c);
  }
  assert.ok(codes.size >= 98, 'Expected unique generated tag codes');

  // 2. Code normalization & anti-open-redirect validation
  assert.strictEqual(qr.normalizeCode('cspc-lf-2026-5t3d8'), 'CSPC-LF-2026-5T3D8');
  assert.strictEqual(qr.normalizeCode('https://whereitis.xyz/qr/CSPC-LF-2026-5T3D8'), 'CSPC-LF-2026-5T3D8');
  assert.strictEqual(qr.normalizeCode('https://whereitis.xyz/reports/LF-2026-0001'), 'LF-2026-0001');
  assert.strictEqual(qr.normalizeCode('https://evil.com/phish'), null);
  assert.strictEqual(qr.normalizeCode('<script>alert(1)</script>'), null);
  assert.strictEqual(qr.normalizeCode('../../etc/passwd'), null);

  // 3. Real QR generation & jsQR round-trip decode
  const url = 'https://whereitis.cspc.edu.ph/qr/CSPC-LF-2026-5T3D8';
  const qrMatrix = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const size = qrMatrix.modules.size;
  const quiet = 4;
  const scale = 4;
  const dim = (size + quiet * 2) * scale;
  const rgba = new Uint8ClampedArray(dim * dim * 4);
  rgba.fill(255);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (qrMatrix.modules.get(r, c)) {
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = (c + quiet) * scale + dx;
            const py = (r + quiet) * scale + dy;
            const idx = (py * dim + px) * 4;
            rgba[idx] = 0;
            rgba[idx + 1] = 0;
            rgba[idx + 2] = 0;
            rgba[idx + 3] = 255;
          }
        }
      }
    }
  }
  const decoded = jsQR(rgba, dim, dim);
  assert.ok(decoded && decoded.data === url, 'QR round-trip decode must match target URL');

  const svg = await qr.toSvg(url);
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'), 'toSvg must return valid SVG');

  // 4. Privacy masking check
  const privateRow = {
    id: 7,
    user_id: 42,
    owner_name: 'Secret Student',
    tag_code: 'CSPC-LF-2026-5T3D8',
    title: 'Tablet',
    category_name: 'Gadgets',
    category_slug: 'gadgets',
    brand_model: 'iPad Air',
    serial_or_mark: 'PRIVATE-SN-1234',
    public_note: 'Safe note',
    photo_url: '/uploads/abc.jpg',
    show_photo_public: 0,
    status: 'safe',
    linked_report_ref: null,
    linked_report_status: null,
    unread_alerts: 2,
    created_at: new Date(),
  };
  const masked = belongingModel.maskForPublic(privateRow);
  assert.strictEqual(masked.user_id, undefined);
  assert.strictEqual(masked.owner_name, undefined);
  assert.strictEqual(masked.serial_or_mark, undefined);
  assert.strictEqual(masked.photo_url, null);
  privateRow.show_photo_public = 1;
  assert.strictEqual(belongingModel.maskForPublic(privateRow).photo_url, '/uploads/abc.jpg');

  // 5. Mocked-DB integration suite against real Express app.js
  const calls = [];
  const sampleUser = {
    id: 101,
    student_no: '2024-00123',
    full_name: 'Maria Santos',
    role: 'user',
    avatar_url: null,
  };
  const sampleBelonging = {
    id: 1,
    user_id: 101,
    owner_name: 'Maria Santos',
    tag_code: 'CSPC-LF-2026-5T3D8',
    title: 'Tablet',
    category_id: 2,
    category_name: 'Gadgets',
    category_slug: 'gadgets',
    category_is_other: 0,
    brand_model: 'iPad Air',
    serial_or_mark: 'PRIVATE-SN-SECRET',
    public_note: 'Safe public message',
    photo_url: null,
    show_photo_public: 0,
    status: 'safe',
    linked_report_id: null,
    linked_report_ref: null,
    linked_report_status: null,
    unread_alerts: 1,
    total_alerts: 1,
    created_at: new Date(),
  };
  const sampleReport = {
    id: 1,
    user_id: 101,
    reporter_name: 'Maria Santos',
    reference_no: 'LF-2026-0001',
    kind: 'lost',
    status: 'open',
    moderation_status: 'approved',
    title: 'Black Nike umbrella',
    description: 'Left near CCS hallway',
    category_id: 4,
    category_name: 'Umbrellas',
    location_id: 2,
    location_name: 'CCS',
    occurred_on: new Date(),
    created_at: new Date(),
    photo_url: null,
    hide_details: 0,
    tags: [],
  };

  db.pool.execute = async (sql, params) => {
    calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
    if (sql.includes('COUNT(*) AS n FROM notifications')) return [[{ n: 1 }]];
    if (sql.includes('SELECT COUNT(*) AS n FROM claims')) return [[{ n: 0 }]];
    if (sql.includes('SELECT full_name, avatar_url FROM users')) return [[sampleUser]];
    if (sql.includes('FROM users WHERE id = ?')) return [[sampleUser]];
    if (sql.includes('FROM categories')) return [[{ id: 2, name: 'Gadgets', slug: 'gadgets', is_other: 0 }]];
    if (sql.includes('INSERT INTO belongings')) return [{ insertId: 1 }];
    if (sql.includes('FROM belongings b') && sql.includes('WHERE b.id = ?')) return [[sampleBelonging]];
    if (sql.includes('FROM belongings b') && sql.includes('WHERE b.tag_code = ?')) {
      return params[0] === 'CSPC-LF-2026-5T3D8' ? [[sampleBelonging]] : [[]];
    }
    if (sql.includes('FROM belongings b') && sql.includes('WHERE b.user_id = ?')) return [[sampleBelonging]];
    if (sql.includes('FROM belonging_alerts ba')) {
      return [[{ id: 1, belonging_id: 1, finder_name: 'Alex', message: 'Left with guard', is_read: 0, created_at: new Date() }]];
    }
    if (sql.includes('UPDATE belonging_alerts SET is_read = 1')) return [{ affectedRows: 1 }];
    if (sql.includes('SELECT COUNT(*) AS n FROM belonging_alerts')) return [[{ n: 0 }]];
    if (sql.includes('INSERT INTO belonging_alerts')) return [{ insertId: 9 }];
    if (sql.includes('INSERT INTO notifications')) return [{ insertId: 55 }];
    if (sql.includes('FROM reports r') && sql.includes('reference_no = ?')) {
      return params[0] === 'LF-2026-0001' ? [[sampleReport]] : [[]];
    }
    if (sql.includes('FROM reports r') && sql.includes('r.user_id = ?')) return [[sampleReport]];
    return [[]];
  };

  const app = require('../app');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;

  try {
    const exp = Date.now() + 600000;
    const payload = '101.2024-00123.user.' + exp;
    const authCookie = 'whereitis_id=' + payload + '.' + hmac.sign(payload);

    // Scanner page & camera permissions policy
    let r = await fetch(base + '/qr/scan');
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get('permissions-policy') || '', /camera=\(self\)/);

    // Local jsQR asset
    r = await fetch(base + '/js/vendor/jsQR.js');
    assert.strictEqual(r.status, 200);

    // QR SVG generation & input check
    r = await fetch(base + '/qr/CSPC-LF-2026-5T3D8/image.svg');
    assert.strictEqual(r.status, 200);
    assert.match(r.headers.get('content-type') || '', /image\/svg\+xml/);
    r = await fetch(base + '/qr/bad-code/image.svg');
    assert.strictEqual(r.status, 404);

    // Unauthenticated /belongings redirects to sign-in
    r = await fetch(base + '/belongings', { redirect: 'manual' });
    assert.strictEqual(r.status, 303);
    assert.ok((r.headers.get('location') || '').includes('/sign-in'));

    // Authenticated /belongings & creation
    r = await fetch(base + '/belongings', { headers: { Cookie: authCookie } });
    assert.strictEqual(r.status, 200);
    let html = await r.text();
    assert.ok(html.includes('CSPC-LF-2026-5T3D8') && html.includes('LF-2026-0001'));

    r = await fetch(base + '/belongings', {
      method: 'POST',
      headers: { Cookie: authCookie, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ title: 'Scientific Calculator', category_id: '2', brand_model: 'Casio fx-991ES' }),
      redirect: 'manual',
    });
    assert.strictEqual(r.status, 303);

    // Public scan landing page privacy check
    r = await fetch(base + '/qr/CSPC-LF-2026-5T3D8');
    assert.strictEqual(r.status, 200);
    html = await r.text();
    assert.ok(html.includes('Tablet') && html.includes('Safe public message'));
    assert.ok(!html.includes('PRIVATE-SN-SECRET'));
    assert.ok(!html.includes('Maria Santos'));
    assert.ok(!html.includes('2024-00123'));

    // Finder message POST
    const tsOld = String(Date.now() - 3000);
    const tokenOld = tsOld + '.' + hmac.sign('guestform.' + tsOld);
    r = await fetch(base + '/qr/CSPC-LF-2026-5T3D8/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        form_token: tokenOld,
        message: 'Found your tablet near CCS hallway.',
        found_location: 'CCS Guard Desk',
      }),
      redirect: 'manual',
    });
    assert.strictEqual(r.status, 303);
    assert.ok((r.headers.get('location') || '').includes('/qr/CSPC-LF-2026-5T3D8?sent=1'));
    const notifInsert = calls.find((c) => c.sql.includes('INSERT INTO notifications'));
    assert.ok(notifInsert && notifInsert.params[1] === 'belonging_found');

    // Report QR code redirects to report detail
    r = await fetch(base + '/qr/LF-2026-0001', { redirect: 'manual' });
    assert.strictEqual(r.status, 303);
    assert.strictEqual(r.headers.get('location'), '/reports/LF-2026-0001');

    // Sticker & print routes
    r = await fetch(base + '/qr/CSPC-LF-2026-5T3D8/sticker');
    assert.strictEqual(r.status, 200);
    r = await fetch(base + '/qr/CSPC-LF-2026-5T3D8/print');
    assert.strictEqual(r.status, 200);

    console.log('ALL QR & BELONGING TESTS PASSED.');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});