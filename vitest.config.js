// vitest.config.js — set the test environment BEFORE any test imports app.js.
const { defineConfig } = require('vitest/config');

const TEST_DB = process.env.TEST_DB_NAME || 'campus_system_test';
process.env.NODE_ENV = 'test';
process.env.DB_NAME = TEST_DB;
process.env.PROCESS_SECRET = process.env.PROCESS_SECRET || 'test-secret-do-not-use-in-production-0123456789';
process.env.APP_URL = process.env.APP_URL || 'http://localhost:3000';
process.env.STAFF_INVITE_CODE = process.env.STAFF_INVITE_CODE || 'test-staff-code';
process.env.HUMAN_GATE = 'off';
process.env.TURNSTILE_SITE_KEY = '';
process.env.TURNSTILE_SECRET_KEY = '';

module.exports = defineConfig({
  test: {
    environment: 'node',
    globals: true,
    // DB state is shared, so do not run test files in parallel workers.
    fileParallelism: false,
    include: ['tests/**/*.test.js'],
    testTimeout: 20000,
  },
});
