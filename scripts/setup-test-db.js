// scripts/setup-test-db.js
<<<<<<< HEAD
// Resets ONLY the test database (default: campus_system_test) from schema.sql,
=======
// Prepares ONLY the test database (default: campus_system_test) from schema.sql,
>>>>>>> 31ad91517da43db52cd8a089378967b9c39f04a8
// seeds lookup values and four deterministic demo accounts, then exits.
// npm test runs this first via `pretest`, so route tests never touch the live
// `whereitis` database even if the developer's .env points there.

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

require('dotenv').config();

const TEST_DB = process.env.TEST_DB_NAME || 'campus_system_test';
if (!/^[A-Za-z0-9_]+$/.test(TEST_DB)) {
  throw new Error('TEST_DB_NAME may only contain letters, numbers and underscores.');
}
process.env.NODE_ENV = 'test';
process.env.DB_NAME = TEST_DB;

const ROOT = path.join(__dirname, '..');

function statements(file, replaceDbName) {
  let sql = fs.readFileSync(path.join(ROOT, file), 'utf8');
  if (replaceDbName) sql = sql.replace(/\bwhereitis\b/g, TEST_DB);
<<<<<<< HEAD
=======
  if (file === 'schema.sql') {
    sql = sql.replace(/\bCREATE TABLE(?!\s+IF NOT EXISTS)/g, 'CREATE TABLE IF NOT EXISTS');
  }
>>>>>>> 31ad91517da43db52cd8a089378967b9c39f04a8
  // Strip -- comments before splitting so a semicolon inside a comment does
  // not create a bogus statement. This schema has no DELIMITER/triggers.
  return sql
    .split(/\r?\n/)
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
  });
  await conn.query(
    `CREATE DATABASE IF NOT EXISTS \`${TEST_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await conn.end();

  const db = require('../db');
  for (const sql of statements('schema.sql', true)) await db.pool.query(sql);
  for (const sql of statements('seed-lookups.sql', false)) await db.pool.query(sql);
  await require('../lib/migrate').run();

  const passwords = require('../lib/passwords');
  const users = [
    ['TEST-0001', 'Test Student', 'student.test@cspc.edu.ph', 'StudentPass123!', 'user'],
    ['TEST-0002', 'Test Owner', 'owner.test@cspc.edu.ph', 'OwnerPass123!', 'user'],
    ['TEST-0003', 'Test Staff', 'staff.test@cspc.edu.ph', 'StaffPass123!', 'staff'],
    ['TEST-0004', 'Test Admin', 'admin.test@cspc.edu.ph', 'AdminPass123!', 'admin'],
  ];
  for (const [studentNo, name, email, password, role] of users) {
    const hash = await passwords.hash(password);
    await db.pool.execute(
      `INSERT INTO users (student_no, full_name, email, password_hash, role, email_verified_at)
       VALUES (?, ?, ?, ?,?, NOW())
       ON DUPLICATE KEY UPDATE
         full_name = VALUES(full_name), password_hash = VALUES(password_hash),
         role = VALUES(role), email_verified_at = NOW()`,
      [studentNo, name, email, hash, role]
    );
  }

  await db.pool.end();
  console.log(`Test database ready: ${TEST_DB}`);
}

main().catch((err) => {
  console.error('Could not prepare test database:', err);
  process.exit(1);
});
