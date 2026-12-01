// lib/migrate.js
// Runs once at server start. If the database was created before the
// "Other (please specify)" feature, add the missing columns and the new
// categories / locations automatically, so nobody has to run SQL by hand.
// Safe to run on every start: it does nothing when everything is in place.
const fs = require('fs');
const path = require('path');
const { pool } = require('../db');

async function hasColumn(table, column) {
  const [rows] = await pool.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
    [table, column]
  );
  return rows.length > 0;
}

async function columnType(table, column) {
  const [rows] = await pool.query(
    'SELECT COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1',
    [table, column]
  );
  return rows.length ? String(rows[0].COLUMN_TYPE || '').toLowerCase() : '';
}

async function hasForeignKey(table, constraint) {
  const [rows] = await pool.query(
    'SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = ? LIMIT 1',
    [table, constraint, 'FOREIGN KEY']
  );
  return rows.length > 0;
}

async function run() {
  const columns = [
    ['categories', 'is_other', 'ALTER TABLE categories ADD COLUMN is_other TINYINT(1) NOT NULL DEFAULT 0'],
    ['locations', 'is_other', 'ALTER TABLE locations ADD COLUMN is_other TINYINT(1) NOT NULL DEFAULT 0'],
    ['reports', 'category_other', 'ALTER TABLE reports ADD COLUMN category_other VARCHAR(60) NULL AFTER category_id'],
    ['reports', 'location_other', 'ALTER TABLE reports ADD COLUMN location_other VARCHAR(120) NULL AFTER location_id'],
    ['reports', 'photo_url', 'ALTER TABLE reports ADD COLUMN photo_url VARCHAR(500) NULL'],
    // Guest reports: no owner, hidden until staff confirm physical receipt and approve.
    ['reports', 'submitter_type', "ALTER TABLE reports ADD COLUMN submitter_type ENUM('registered','guest') NOT NULL DEFAULT 'registered' AFTER user_id"],
    ['reports', 'moderation_status', "ALTER TABLE reports ADD COLUMN moderation_status ENUM('approved','pending','rejected') NOT NULL DEFAULT 'approved' AFTER submitter_type"],
    ['reports', 'moderated_by', 'ALTER TABLE reports ADD COLUMN moderated_by INT NULL AFTER moderation_status'],
    ['reports', 'moderated_at', 'ALTER TABLE reports ADD COLUMN moderated_at DATETIME NULL AFTER moderated_by'],
    ['reports', 'moderation_note', 'ALTER TABLE reports ADD COLUMN moderation_note VARCHAR(255) NULL AFTER moderated_at'],
    ['reports', 'office_received_location', "ALTER TABLE reports ADD COLUMN office_received_location ENUM('lost_found_office','campus_gate_guard') NULL AFTER moderation_note"],
    ['reports', 'office_received_by', 'ALTER TABLE reports ADD COLUMN office_received_by INT NULL AFTER office_received_location'],
    ['reports', 'office_received_at', 'ALTER TABLE reports ADD COLUMN office_received_at DATETIME NULL AFTER office_received_by'],
    ['reports', 'office_received_proof_type', "ALTER TABLE reports ADD COLUMN office_received_proof_type ENUM('qr_code','paper_receipt') NULL AFTER office_received_at"],
    ['reports', 'office_received_proof_ref', 'ALTER TABLE reports ADD COLUMN office_received_proof_ref VARCHAR(120) NULL AFTER office_received_proof_type'],
    ['reports', 'guest_dropoff_location', "ALTER TABLE reports ADD COLUMN guest_dropoff_location ENUM('lost_found_office','campus_gate_guard') NULL AFTER office_received_proof_ref"],
    ['reports', 'guest_contact_name', 'ALTER TABLE reports ADD COLUMN guest_contact_name VARCHAR(120) NULL AFTER moderation_note'],
    ['reports', 'guest_contact_email', 'ALTER TABLE reports ADD COLUMN guest_contact_email VARCHAR(160) NULL AFTER guest_contact_name'],
    ['reports', 'guest_contact_phone', 'ALTER TABLE reports ADD COLUMN guest_contact_phone VARCHAR(20) NULL AFTER guest_contact_email'],
    ['reports', 'submitter_ip_hash', 'ALTER TABLE reports ADD COLUMN submitter_ip_hash CHAR(64) NULL AFTER guest_contact_phone'],
    // Claim verification: a finder can hide a found item's description + photo from public
    // pages and ask claimants one question that only the true owner could answer.
    ['reports', 'hide_details', 'ALTER TABLE reports ADD COLUMN hide_details TINYINT(1) NOT NULL DEFAULT 0'],
    ['reports', 'verification_question', 'ALTER TABLE reports ADD COLUMN verification_question VARCHAR(200) NULL'],
    ['claims', 'verification_answer', 'ALTER TABLE claims ADD COLUMN verification_answer VARCHAR(500) NULL'],
    // Strong passwords (scrypt) replace the old 4-digit PIN. Old accounts keep their PIN hash
    // until they sign in once and choose a new password.
    ['users', 'password_hash', 'ALTER TABLE users ADD COLUMN password_hash VARCHAR(255) NULL AFTER email'],
    // Roles: student accounts keep the existing 'user' value. 'teacher' is new.
    ['users', 'role', "ALTER TABLE users ADD COLUMN role ENUM('user','staff','teacher','admin') NOT NULL DEFAULT 'user' AFTER contact_no"],
    // Forgot-password tokens (separate from email-verification tokens).
    ['users', 'reset_token_hash', 'ALTER TABLE users ADD COLUMN reset_token_hash CHAR(64) NULL AFTER verify_sent_at'],
    ['users', 'reset_token_expires', 'ALTER TABLE users ADD COLUMN reset_token_expires DATETIME NULL AFTER reset_token_hash'],
    ['users', 'reset_sent_at', 'ALTER TABLE users ADD COLUMN reset_sent_at DATETIME NULL AFTER reset_token_expires'],
    // Email alerts for important notifications (claims, messages, ...). On for everyone by default.
    ['users', 'email_notifications', 'ALTER TABLE users ADD COLUMN email_notifications TINYINT(1) NOT NULL DEFAULT 1'],
    ['notifications', 'emailed_at', 'ALTER TABLE notifications ADD COLUMN emailed_at DATETIME NULL'],
    // Profile picture: a /uploads/<random>.<ext> path (the image itself lives in uploaded_images).
    ['users', 'avatar_url', 'ALTER TABLE users ADD COLUMN avatar_url VARCHAR(500) NULL'],
  ];
  // Email verification. Accounts that existed before this feature are marked verified so nobody
  // is locked out; only accounts registered from now on must enter the emailed code.
  const needsVerifyBackfill = !(await hasColumn('users', 'email_verified_at'));
  columns.push(
    ['users', 'email_verified_at', 'ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL'],
    ['users', 'verify_token_hash', 'ALTER TABLE users ADD COLUMN verify_token_hash CHAR(64) NULL'],
    ['users', 'verify_token_expires', 'ALTER TABLE users ADD COLUMN verify_token_expires DATETIME NULL'],
    // Last page visit, so the admin Users page can show who is active right now.
    ['users', 'last_seen_at', 'ALTER TABLE users ADD COLUMN last_seen_at DATETIME NULL'],
    ['users', 'verify_sent_at', 'ALTER TABLE users ADD COLUMN verify_sent_at DATETIME NULL'],
    // Nexus campus map: a room points at the building that carries the pin / roof outline.
    // lat/lng = the pin (or the outline's centre); outline = JSON [[lat,lng], ...] roof corners.
    ['locations', 'parent_id', 'ALTER TABLE locations ADD COLUMN parent_id INT NULL'],
    ['locations', 'lat', 'ALTER TABLE locations ADD COLUMN lat DECIMAL(9,6) NULL'],
    ['locations', 'lng', 'ALTER TABLE locations ADD COLUMN lng DECIMAL(9,6) NULL'],
    ['locations', 'outline', 'ALTER TABLE locations ADD COLUMN outline TEXT NULL'],
  );
  let changed = false;
  for (const [table, column, sql] of columns) {
    if (!(await hasColumn(table, column))) {
      await pool.query(sql);
      changed = true;
      console.log('Database updated: added ' + table + '.' + column);
    }
  }

  if (!(await hasForeignKey('reports', 'fk_reports_office_received_by'))) {
    await pool.query(
      'ALTER TABLE reports ADD CONSTRAINT fk_reports_office_received_by FOREIGN KEY (office_received_by) REFERENCES users(id) ON DELETE SET NULL'
    );
    console.log('Database updated: added reports.office_received_by foreign key');
  }

  const [reopenedGuestReports] = await pool.query(
    `UPDATE reports
        SET moderation_status = 'pending', moderated_by = NULL, moderated_at = NULL, moderation_note = NULL
      WHERE submitter_type = 'guest' AND kind = 'found'
        AND moderation_status = 'approved' AND office_received_at IS NULL`
  );
  if (reopenedGuestReports.affectedRows) {
    console.log(
      'Database updated: ' + reopenedGuestReports.affectedRows +
      ' previously public guest report(s) returned to review until office receipt is confirmed'
    );
  }

  if (needsVerifyBackfill) {
    await pool.query('UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL');
    console.log('Database updated: existing accounts marked as email-verified');
  }

  // Admin rights are NEVER derived from an ID number. The only automatic
  // promotion is an explicit allow-list in .env (ADMIN_EMAILS, comma-separated),
  // and only for accounts whose email has been verified (the owner clicked the
  // link we sent, or signed in through Google), so nobody can claim an address
  // they do not control. Everyone else is promoted by hand in the database.
  const adminEmails = String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (adminEmails.length) {
    const [adminUpdates] = await pool.query(
      "UPDATE users SET role = 'admin' WHERE LOWER(email) IN (?) AND email_verified_at IS NOT NULL AND role <> 'admin'",
      [adminEmails]
    );
    if (adminUpdates.affectedRows) {
      console.log('Database updated: ADMIN_EMAILS account(s) given the admin role');
    }
  }

  // Older installs used ENUM('user','staff','admin'). Add 'teacher' without
  // touching a single existing role value.
  const roleType = await columnType('users', 'role');
  if (roleType && !roleType.includes("'teacher'")) {
    await pool.query("ALTER TABLE users MODIFY role ENUM('user','staff','teacher','admin') NOT NULL DEFAULT 'user'");
    console.log('Database updated: users.role now accepts teacher accounts');
  }

  // The old "Academic" copy of the CCS building now sits with the other CCS places.
  await pool.query("UPDATE locations SET zone = 'College of Computer Studies' WHERE name = 'College of Computer Studies Building' AND zone = 'Academic'");

  // Map grouping. Runs only while no location has a parent yet, so it never overrides
  // what an admin sets later, and it is retried on the next start if it ever fails.
  try {
    await groupLocationsUnderBuildings();
  } catch (err) {
    console.error('Location grouping skipped:', err.message);
  }

  const [[row]] = await pool.query('SELECT COUNT(*) AS n FROM categories WHERE is_other = 1');
  if (row.n === 0) {
    const file = path.join(__dirname, '..', 'add-more-categories-locations.sql');
    const statements = fs.readFileSync(file, 'utf8')
      .split(/;\s*\n/)
      .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
      .filter((s) => s && !/^ALTER TABLE/i.test(s));
    for (const sql of statements) await pool.query(sql);
    console.log('Database updated: added more categories and CSPC campus locations');
  }

  // The old PIN columns must be allowed to be empty: new accounts do not have a PIN,
  // and upgraded accounts have theirs erased.
  const [pinCols] = await pool.query(
    "SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' " +
    "AND COLUMN_NAME IN ('pin_salt', 'pin_hash') AND IS_NULLABLE = 'NO'"
  );
  for (const c of pinCols) {
    const type = c.COLUMN_NAME === 'pin_salt' ? 'CHAR(32)' : 'CHAR(64)';
    await pool.query('ALTER TABLE users MODIFY ' + c.COLUMN_NAME + ' ' + type + ' NULL');
    console.log('Database updated: users.' + c.COLUMN_NAME + ' may now be empty');
  }

  // A guest report has no owner, so user_id must allow NULL.
  const [userIdCol] = await pool.query(
    "SELECT IS_NULLABLE FROM information_schema.COLUMNS " +
    "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'reports' AND COLUMN_NAME = 'user_id'"
  );
  if (userIdCol.length && userIdCol[0].IS_NULLABLE === 'NO') {
    await pool.query('ALTER TABLE reports MODIFY COLUMN user_id INT NULL');
    console.log('Database updated: reports.user_id may now be NULL');
  }

  // Tables added after the original schema. IF NOT EXISTS makes this safe
  // on every boot, including databases built from the very first schema.sql.
  const tables = [
    `CREATE TABLE IF NOT EXISTS tags (
       id INT PRIMARY KEY AUTO_INCREMENT,
       slug VARCHAR(40) NOT NULL UNIQUE,
       label VARCHAR(60) NOT NULL,
       sort_order INT NOT NULL DEFAULT 0
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS report_tags (
       report_id INT NOT NULL,
       tag_id INT NOT NULL,
       PRIMARY KEY (report_id, tag_id),
       FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
       FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE,
       INDEX idx_report_tags_tag (tag_id)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS guest_claim_requests (
       id INT AUTO_INCREMENT PRIMARY KEY,
       report_id INT NOT NULL,
       claimant_name VARCHAR(120) NOT NULL,
       contact_info VARCHAR(160) NULL,
       proof_text VARCHAR(1000) NOT NULL,
       distinguishing_features VARCHAR(500) NOT NULL,
       verification_answer VARCHAR(500) NULL,
       submitter_ip_hash CHAR(64) NOT NULL,
       status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
       decided_by INT NULL,
       decided_at DATETIME NULL,
       decision_note VARCHAR(255) NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       CONSTRAINT fk_guest_claim_requests_report FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
       CONSTRAINT fk_guest_claim_requests_decided_by FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL,
       INDEX idx_guest_claim_requests_status (status, created_at),
       INDEX idx_guest_claim_requests_report_status (report_id, status),
       INDEX idx_guest_claim_requests_source (submitter_ip_hash, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS guest_recoveries (
       id INT AUTO_INCREMENT PRIMARY KEY,
       report_id INT NOT NULL,
       finder_name VARCHAR(120) NOT NULL,
       contact_info VARCHAR(160) NOT NULL,
       found_location VARCHAR(160) NOT NULL,
       found_on DATE NOT NULL,
       submitter_ip_hash CHAR(64) NOT NULL,
       status ENUM('pending','received','rejected') NOT NULL DEFAULT 'pending',
       office_received_location ENUM('lost_found_office','campus_gate_guard') NULL,
       office_received_by INT NULL,
       office_received_at DATETIME NULL,
       office_received_proof_type ENUM('qr_code','paper_receipt') NULL,
       office_received_proof_ref VARCHAR(120) NULL,
       decided_by INT NULL,
       decided_at DATETIME NULL,
       decision_note VARCHAR(255) NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       CONSTRAINT fk_guest_recoveries_report FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
       CONSTRAINT fk_guest_recoveries_receiver FOREIGN KEY (office_received_by) REFERENCES users(id) ON DELETE SET NULL,
       CONSTRAINT fk_guest_recoveries_decided_by FOREIGN KEY (decided_by) REFERENCES users(id) ON DELETE SET NULL,
       INDEX idx_guest_recoveries_status (status, created_at),
       INDEX idx_guest_recoveries_report_status (report_id, status),
       INDEX idx_guest_recoveries_source (submitter_ip_hash, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS report_notes (
       id INT AUTO_INCREMENT PRIMARY KEY,
       report_id INT NOT NULL,
       author_user_id INT NOT NULL,
       body VARCHAR(500) NOT NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       CONSTRAINT fk_report_notes_report FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
       CONSTRAINT fk_report_notes_author FOREIGN KEY (author_user_id) REFERENCES users(id) ON DELETE RESTRICT,
       INDEX idx_report_notes_report_created (report_id, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS notifications (
       id INT AUTO_INCREMENT PRIMARY KEY,
       user_id INT NOT NULL,
       type ENUM('claim_filed','claim_decided','status_changed','message_received','comment_added','belonging_found','guest_report_submitted','guest_claim_submitted','guest_recovery') NOT NULL,
       report_id INT NULL,
       body VARCHAR(255) NOT NULL,
       link VARCHAR(200) NOT NULL,
       is_read TINYINT(1) NOT NULL DEFAULT 0,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
       CONSTRAINT fk_notifications_report FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
       INDEX idx_notifications_user_unread (user_id, is_read, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS conversations (
       id INT AUTO_INCREMENT PRIMARY KEY,
       report_id INT NULL,
       belonging_id INT NULL,
       owner_user_id INT NOT NULL,
       starter_user_id INT NOT NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       last_message_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       UNIQUE KEY uniq_conversation_pair (report_id, owner_user_id, starter_user_id),
       UNIQUE KEY uniq_conversation_belonging (belonging_id, owner_user_id, starter_user_id),
       CONSTRAINT fk_conversations_report FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE CASCADE,
       CONSTRAINT fk_conversations_owner FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT,
       CONSTRAINT fk_conversations_starter FOREIGN KEY (starter_user_id) REFERENCES users(id) ON DELETE RESTRICT,
       INDEX idx_conversations_owner (owner_user_id, last_message_at),
       INDEX idx_conversations_starter (starter_user_id, last_message_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS messages (
       id INT AUTO_INCREMENT PRIMARY KEY,
       conversation_id INT NOT NULL,
       sender_user_id INT NOT NULL,
       body VARCHAR(1000) NOT NULL,
       read_at DATETIME NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       CONSTRAINT fk_messages_conversation FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
       CONSTRAINT fk_messages_sender FOREIGN KEY (sender_user_id) REFERENCES users(id) ON DELETE RESTRICT,
       INDEX idx_messages_conversation (conversation_id, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    // One reaction per person per message (like / heart / haha / angry).
    `CREATE TABLE IF NOT EXISTS message_reactions (
       message_id INT NOT NULL,
       user_id INT NOT NULL,
       reaction VARCHAR(10) NOT NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       PRIMARY KEY (message_id, user_id),
       CONSTRAINT fk_msgreact_message FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
       CONSTRAINT fk_msgreact_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];
  // Report photos are stored here so they survive redeploys and work on any host.
  tables.push(
    `CREATE TABLE IF NOT EXISTS uploaded_images (
       name VARCHAR(64) NOT NULL PRIMARY KEY,
       mime_type VARCHAR(40) NOT NULL,
       data MEDIUMBLOB NOT NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS uploaded_image_chunks (
       name VARCHAR(64) NOT NULL,
       seq INT NOT NULL,
       data MEDIUMBLOB NOT NULL,
       PRIMARY KEY (name, seq)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  );
  // One-time 6-digit email codes (registration, verifying an old account, password reset).
  // Only a keyed hash of the code is stored. See lib/otp.js.
  tables.push(
    `CREATE TABLE IF NOT EXISTS email_otps (
       id INT AUTO_INCREMENT PRIMARY KEY,
       purpose VARCHAR(12) NOT NULL,
       email VARCHAR(160) NOT NULL,
       code_hash CHAR(64) NOT NULL,
       expires_at DATETIME NOT NULL,
       attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
       sent_at DATETIME NOT NULL,
       UNIQUE KEY uq_email_otps (purpose, email),
       INDEX idx_email_otps_expires (expires_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  );
  // Tagged items + QR scan alerts
  tables.push(
    `CREATE TABLE IF NOT EXISTS belongings (
       id INT AUTO_INCREMENT PRIMARY KEY,
       user_id INT NOT NULL,
       tag_code VARCHAR(28) NOT NULL,
       title VARCHAR(120) NOT NULL,
       category_id INT NOT NULL,
       category_other VARCHAR(60) NULL,
       brand_model VARCHAR(120) NULL,
       serial_or_mark VARCHAR(160) NULL,
       public_note VARCHAR(500) NULL,
       photo_url VARCHAR(500) NULL,
       show_photo_public TINYINT(1) NOT NULL DEFAULT 0,
       status ENUM('safe','lost','retired') NOT NULL DEFAULT 'safe',
       linked_report_id INT NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
       UNIQUE KEY uniq_belongings_tag_code (tag_code),
       CONSTRAINT fk_belongings_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
       CONSTRAINT fk_belongings_category FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT,
       CONSTRAINT fk_belongings_report FOREIGN KEY (linked_report_id) REFERENCES reports(id) ON DELETE SET NULL,
       INDEX idx_belongings_user (user_id, status, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    `CREATE TABLE IF NOT EXISTS belonging_alerts (
       id INT AUTO_INCREMENT PRIMARY KEY,
       belonging_id INT NOT NULL,
       sender_user_id INT NULL,
       finder_name VARCHAR(120) NULL,
       finder_contact VARCHAR(160) NULL,
       found_location VARCHAR(160) NULL,
       message VARCHAR(1000) NOT NULL,
       sender_ip_hash CHAR(64) NULL,
       awaiting_office_receipt TINYINT(1) NOT NULL DEFAULT 0,
       office_received_location ENUM('lost_found_office','campus_gate_guard') NULL,
       office_received_by INT NULL,
       office_received_at DATETIME NULL,
       office_received_proof_type ENUM('qr_code','paper_receipt') NULL,
       office_received_proof_ref VARCHAR(120) NULL,
       is_read TINYINT(1) NOT NULL DEFAULT 0,
       owner_reply VARCHAR(1000) NULL,
       replied_at DATETIME NULL,
       created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
       CONSTRAINT fk_belonging_alerts_belonging FOREIGN KEY (belonging_id) REFERENCES belongings(id) ON DELETE CASCADE,
       CONSTRAINT fk_belonging_alerts_sender FOREIGN KEY (sender_user_id) REFERENCES users(id) ON DELETE SET NULL,
       CONSTRAINT fk_belonging_alerts_office_receiver FOREIGN KEY (office_received_by) REFERENCES users(id) ON DELETE SET NULL,
       INDEX idx_belonging_alerts_belonging (belonging_id, created_at),
       INDEX idx_belonging_alerts_ip (sender_ip_hash, created_at)
     ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
  );
  for (const sql of tables) await pool.query(sql);

  // Guest claim requests: how staff can reach the claimant (email preferred, phone allowed).
  // Nullable so requests filed before this field existed stay valid. Added here, after the
  // table is guaranteed to exist.
  if (!(await hasColumn('guest_claim_requests', 'contact_info'))) {
    await pool.query('ALTER TABLE guest_claim_requests ADD COLUMN contact_info VARCHAR(160) NULL AFTER claimant_name');
    console.log('Database updated: added guest_claim_requests.contact_info');
  }

  // Messaging a commenter: one thread per PAIR of people per report (it used to be one per sender
  // per report). Add the new key first, because the report_id foreign key needs an index to lean on.
  const [oldConvKey] = await pool.query(
    "SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'conversations' AND INDEX_NAME = 'uniq_conversation' LIMIT 1"
  );
  // Chats can also belong to a TAGGED ITEM (a finder scanned the QR sticker), not only to a report.
  if (!(await hasColumn('conversations', 'belonging_id'))) {
    await pool.query('ALTER TABLE conversations MODIFY report_id INT NULL');
    await pool.query('ALTER TABLE conversations ADD COLUMN belonging_id INT NULL AFTER report_id');
    await pool.query('ALTER TABLE conversations ADD UNIQUE KEY uniq_conversation_belonging (belonging_id, owner_user_id, starter_user_id)');
  }
  // (belongings is created later in the tables list on a brand-new install, so the key is added here.)
  if (!(await hasForeignKey('conversations', 'fk_conversations_belonging'))) {
    await pool.query('ALTER TABLE conversations ADD CONSTRAINT fk_conversations_belonging FOREIGN KEY (belonging_id) REFERENCES belongings(id) ON DELETE CASCADE');
  }
  if (oldConvKey.length) {
    await pool.query('ALTER TABLE conversations ADD UNIQUE KEY uniq_conversation_pair (report_id, owner_user_id, starter_user_id)');
    await pool.query('ALTER TABLE conversations DROP INDEX uniq_conversation');
  }

  const belongingAlertColumns = [
    ['awaiting_office_receipt', 'ALTER TABLE belonging_alerts ADD COLUMN awaiting_office_receipt TINYINT(1) NOT NULL DEFAULT 0'],
    ['office_received_location', "ALTER TABLE belonging_alerts ADD COLUMN office_received_location ENUM('lost_found_office','campus_gate_guard') NULL"],
    ['office_received_by', 'ALTER TABLE belonging_alerts ADD COLUMN office_received_by INT NULL'],
    ['office_received_at', 'ALTER TABLE belonging_alerts ADD COLUMN office_received_at DATETIME NULL'],
    ['office_received_proof_type', "ALTER TABLE belonging_alerts ADD COLUMN office_received_proof_type ENUM('qr_code','paper_receipt') NULL"],
    ['office_received_proof_ref', 'ALTER TABLE belonging_alerts ADD COLUMN office_received_proof_ref VARCHAR(120) NULL'],
  ];
  for (const [column, sql] of belongingAlertColumns) {
    if (!(await hasColumn('belonging_alerts', column))) {
      await pool.query(sql);
      console.log('Database updated: added belonging_alerts.' + column);
    }
  }
  if (!(await hasForeignKey('belonging_alerts', 'fk_belonging_alerts_office_receiver'))) {
    await pool.query(
      'ALTER TABLE belonging_alerts ADD CONSTRAINT fk_belonging_alerts_office_receiver FOREIGN KEY (office_received_by) REFERENCES users(id) ON DELETE SET NULL'
    );
    console.log('Database updated: added belonging_alerts.office_received_by foreign key');
  }

  const notifType = await columnType('notifications', 'type');
  if (notifType && (!notifType.includes("'belonging_found'") || !notifType.includes("'guest_report_submitted'") || !notifType.includes("'guest_claim_submitted'") || !notifType.includes("'guest_recovery'"))) {
    await pool.query(
      "ALTER TABLE notifications MODIFY COLUMN type ENUM('claim_filed','claim_decided','status_changed','message_received','comment_added','belonging_found','guest_report_submitted','guest_claim_submitted','guest_recovery') NOT NULL"
    );
    console.log('Database updated: notifications.type accepts guest recovery alerts');
  }

  await pool.query(
    `INSERT IGNORE INTO tags (slug, label, sort_order) VALUES
       ('urgent','Urgent',1), ('electronics','Electronics',2), ('documents','Documents',3),
       ('clothing','Clothing',4), ('accessories','Accessories',5)`
  );

  // Older installs created the photo-chunk column as plain BLOB (max 65,535 bytes), which
  // silently cut big photos short. Widen it. New uploads are then stored whole.
  const chunkType = await columnType('uploaded_image_chunks', 'data');
  if (chunkType === 'blob') {
    await pool.query('ALTER TABLE uploaded_image_chunks MODIFY COLUMN data MEDIUMBLOB NOT NULL');
    console.log('Database updated: uploaded_image_chunks.data widened to MEDIUMBLOB (photos were being cut off)');
  }

  // Stored photo names are 32 hex characters + extension. ".webp" makes 37, which did not fit the
  // old CHAR(36) column, so every WebP upload failed with "Data too long for column 'name'" (HTTP 500).
  // Widen both columns on existing databases.
  for (const t of ['uploaded_images', 'uploaded_image_chunks']) {
    const nameType = await columnType(t, 'name');
    if (nameType && nameType !== 'varchar(64)') {
      await pool.query('ALTER TABLE ' + t + ' MODIFY COLUMN name VARCHAR(64) NOT NULL');
      console.log('Database updated: ' + t + '.name widened to VARCHAR(64) (WebP photos were rejected)');
    }
  }

  // Last, and fenced off: a problem importing old photos must never stop the app from starting.
  await importLegacyPhotos();
}

// Which building each group of rooms belongs to. Children are matched by zone (colleges, admin)
// or by exact name (shared spaces). Anything not listed here keeps parent_id NULL and is placed
// by hand in the admin map tool (e.g. the Student Services offices).
const BUILDING_ZONES = [
  ['Graduate School', 'Graduate School Building'],
  ['College of Computer Studies', 'College of Computer Studies Building'],
  ['College of Engineering & Architecture', 'College of Engineering and Architecture Building'],
  ['College of Health Sciences', 'College of Health Sciences Building'],
  ['College of Tourism, Hospitality & Business Mgmt', 'College of Tourism, Hospitality and Business Management Building'],
  ['College of Technological & Developmental Education', 'College of Technological and Developmental Education Building'],
  ['College of Arts & Sciences', 'College of Arts and Sciences Building'],
  ['Administration & Offices', 'Administration Building'],
];
const NAMED_CHILDREN = [
  ['Library', ['Library - Reading Area', 'Library - Computer / Internet Area', 'Learning Resources and Development Office']],
  ['Gymnasium', ['Covered Court', 'Sports Development Office']],
  ['Canteen / Food Court', ['Food Stalls']],
  ['Quadrangle / Open Plaza', ['Flagpole Area']],
];

async function groupLocationsUnderBuildings() {
  const [[have]] = await pool.query('SELECT COUNT(*) AS n FROM locations WHERE parent_id IS NOT NULL');
  if (have.n > 0) return;

  const idOf = async (name) => {
    const [rows] = await pool.query('SELECT id FROM locations WHERE name = ? LIMIT 1', [name]);
    return rows.length ? rows[0].id : null;
  };

  let linked = 0;
  for (const [zone, parentName] of BUILDING_ZONES) {
    const parentId = await idOf(parentName);
    if (!parentId) continue;
    const [res] = await pool.query(
      'UPDATE locations SET parent_id = ? WHERE zone = ? AND id <> ? AND parent_id IS NULL',
      [parentId, zone, parentId]
    );
    linked += res.affectedRows;
  }
  for (const [parentName, children] of NAMED_CHILDREN) {
    const parentId = await idOf(parentName);
    if (!parentId) continue;
    const [res] = await pool.query(
      'UPDATE locations SET parent_id = ? WHERE name IN (?) AND id <> ? AND parent_id IS NULL',
      [parentId, children, parentId]
    );
    linked += res.affectedRows;
  }
  if (linked) console.log('Database updated: grouped ' + linked + ' locations under their buildings');
}

// One-time import of any photos already sitting in public/uploads/ (older installs).
// Each file is handled on its own; one bad file is reported and skipped.
async function importLegacyPhotos() {
  try {
    const up = require('../middleware/upload');
    if (!fs.existsSync(up.UPLOAD_DIR)) return;
    const files = fs.readdirSync(up.UPLOAD_DIR).filter((f) => up.NAME_RE.test(f));
    let imported = 0;
    for (const f of files) {
      try {
        if (await up.storeImage(f, up.MIME_BY_EXT[path.extname(f)], fs.readFileSync(path.join(up.UPLOAD_DIR, f)))) imported++;
      } catch (err) {
        console.error('Photo import skipped for ' + f + ':', err.message);
      }
    }
    if (imported) console.log('Database updated: imported ' + imported + ' existing photo(s) into uploaded_images');
  } catch (err) {
    console.error('Photo import skipped:', err.message);
  }
}

module.exports = { run };
