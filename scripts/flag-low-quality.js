// scripts/flag-low-quality.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// One-off cleanup for reports that were published BEFORE lib/reportQuality.js
// existed (titles like "kkkkkk", gibberish descriptions).
//
//   node scripts/flag-low-quality.js           DRY RUN: only lists what would be hidden
//   node scripts/flag-low-quality.js --apply   hides them (moderation_status = 'rejected')
//
// "Hidden" means every public page, search, the Nexus scanner and the match
// engine stop seeing the report; nothing is deleted. To restore one:
//   UPDATE reports SET moderation_status = 'approved', moderation_note = NULL
//    WHERE reference_no = 'LF-2026-0001'
//      AND (submitter_type <> 'guest' OR office_received_at IS NOT NULL);
// -----------------------------------------------------------------------
require('dotenv').config();
const { pool } = require('../db');
const quality = require('../lib/reportQuality');

const NOTE_PREFIX = 'Auto-flagged: ';

(async () => {
  const apply = process.argv.includes('--apply');
  const [rows] = await pool.query(
    "SELECT id, reference_no, kind, title, description FROM reports WHERE moderation_status = 'approved' ORDER BY id"
  );

  const flagged = [];
  for (const r of rows) {
    const t = quality.checkTitle(r.title);
    const d = quality.checkDescription(r.description);
    if (!t.ok || !d.ok) {
      flagged.push({ ...r, why: !t.ok ? 'title' : 'description' });
    }
  }

  console.log('Checked ' + rows.length + ' published report(s); ' + flagged.length + ' look low-quality.\n');
  flagged.forEach((r) => {
    console.log(r.reference_no + '  [' + r.kind + ', bad ' + r.why + ']  "' + r.title + '"  /  "' + String(r.description).slice(0, 50) + '"');
  });

  if (!flagged.length) { await pool.end(); return; }

  if (!apply) {
    console.log('\nDRY RUN: nothing was changed. Review the list, then run with --apply to hide these.');
  } else {
    for (const r of flagged) {
      await pool.query(
        "UPDATE reports SET moderation_status = 'rejected', moderation_note = ? WHERE id = ?",
        [NOTE_PREFIX + 'unclear ' + r.why, r.id]
      );
    }
    console.log('\nHidden ' + flagged.length + ' report(s). They are not deleted.');
  }
  await pool.end();
})().catch((err) => { console.error(err.message); process.exit(1); });
