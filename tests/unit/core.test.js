// Vitest globals (describe/it/expect/afterAll) are enabled in vitest.config.js.
const matching = require('../../lib/matching');
const passwords = require('../../lib/passwords');
const validate = require('../../middleware/validate');
const reportModel = require('../../models/reportModel');
const { pool } = require('../../db');

afterAll(async () => { await pool.end(); });

const baseA = {
  category_id: 2, location_id: 3, occurred_on: '2026-11-20',
  title: 'Black backpack with blue strap', description: 'Black backpack with blue strap and a small keychain',
};
const baseB = {
  category_id: 2, location_id: 3, occurred_on: '2026-11-21',
  title: 'Black backpack with blue strap', description: 'Found a black backpack near the library with a keychain',
};

describe('deterministic matching (lib/matching.js)', () => {
  it('lowercases and removes stop words', () => {
    expect(matching.tokenize('The Black BACKPACK of Juan')).toEqual(['black', 'backpack', 'juan']);
  });

  it('handles apostrophes, accents and emoji without throwing', () => {
    const tokens = matching.tokenize("Juan's blue backpack 😀 ñ");
    expect(tokens).toContain('juan');
    expect(tokens).toContain('blue');
    expect(tokens).toContain('backpack');
    expect(tokens).not.toContain('😀');
  });

  it('awards exactly 40 extra points for the same category', () => {
    const different = matching.scoreMatch(baseA, { ...baseB, category_id: 99 });
    const same = matching.scoreMatch(baseA, baseB);
    expect(same.score - different.score).toBe(40);
    expect(same.reasons).toContain('Same category');
    expect(different.reasons).not.toContain('Same category');
  });

  it('awards same-location and within-3-days points', () => {
    const result = matching.scoreMatch(baseA, baseB);
    expect(result.reasons).toContain('Same location');
    expect(result.reasons).toContain('Within 3 days');
    expect(result.score).toBeGreaterThanOrEqual(80);
  });

  it('requires two overlapping title words', () => {
    const one = matching.scoreMatch(baseA, { ...baseB, title: 'Black wallet' });
    expect(one.reasons.some((r) => r.startsWith('Title words overlap'))).toBe(false);

    const two = matching.scoreMatch(baseA, baseB);
    expect(two.reasons.some((r) => r.startsWith('Title words overlap'))).toBe(true);
  });

  it('gives a human-readable reason for every point', () => {
    const result = matching.scoreMatch(baseA, baseB);
    expect(result.reasons.length).toBeGreaterThan(0);
    result.reasons.forEach((reason) => expect(typeof reason).toBe('string'));
  });
});

describe('report list search (models/reportModel.js)', () => {
  it('searches report references with a bound parameter', async () => {
    const execute = vi.spyOn(pool, 'execute')
      .mockResolvedValueOnce([[{ total: 0 }], []])
      .mockResolvedValueOnce([[], []]);

    try {
      await reportModel.list({ q: 'LF-2026-0123' });

      const [sql, params] = execute.mock.calls[0];
      expect(sql).toContain('r.reference_no LIKE ?');
      expect(sql).not.toContain('LF-2026-0123');
      expect(params).toEqual([
        '%LF-2026-0123%',
        '%LF-2026-0123%',
        '%LF-2026-0123%',
      ]);
    } finally {
      execute.mockRestore();
    }
  });
});

describe('password policy and hashing (lib/passwords.js)', () => {
  it('rejects a 9-character password (boundary)', () => {
    expect(passwords.validate('Blue#2026', {})).toBeTruthy();
  });

  it('accepts a strong 10+ character password', () => {
    expect(passwords.validate('BlueOcean#2026', {})).toBeNull();
  });

  it('hashes and verifies a correct password', async () => {
    const hash = await passwords.hash('BlueOcean#2026');
    expect(hash).toMatch(/^scrypt\$/);
    expect(hash).not.toContain('BlueOcean');
    expect(await passwords.verify('BlueOcean#2026', hash)).toBe(true);
  });

  it('rejects a wrong password against the same hash', async () => {
    const hash = await passwords.hash('BlueOcean#2026');
    expect(await passwords.verify('WrongPassword123!', hash)).toBe(false);
  });
});

describe('server-side validation (middleware/validate.js)', () => {
  it('trims and rejects blank required values', () => {
    expect(validate.required('Title')('   ').ok).toBe(false);
    expect(validate.required('Title')('  ID  ').value).toBe('ID');
  });

  it('enforces the 255/256 boundary', () => {
    expect(validate.maxLen(255, 'Title')('a'.repeat(255)).ok).toBe(true);
    expect(validate.maxLen(255, 'Title')('a'.repeat(256)).ok).toBe(false);
  });

  it('uses an allow-list for oneOf', () => {
    expect(validate.oneOf(['lost', 'found'], 'Kind')('found').ok).toBe(true);
    expect(validate.oneOf(['lost', 'found'], 'Kind')('dropped').ok).toBe(false);
  });

  it('composes rules and keeps the first error', () => {
    const rule = validate.compose(validate.required('Title'), validate.maxLen(5, 'Title'));
    expect(rule('').error).toContain('required');
    expect(rule('abcdef').error).toContain('5 characters or fewer');
    expect(rule('abcde').ok).toBe(true);
  });
});
