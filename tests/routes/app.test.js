// Vitest globals (describe/it/expect/afterAll) are enabled in vitest.config.js.
const request = require('supertest');
const app = require('../../app');
const { pool } = require('../../db');
const hmac = require('../../lib/hmac');
const notificationModel = require('../../models/notificationModel');

afterAll(async () => { await pool.end(); });

async function csrfFor(agent, path) {
  const page = await agent.get(path);
  expect(page.status).toBe(200);
  const match = page.text.match(/name="_csrf"\s+value="([^"]+)"/);
  expect(match, `CSRF input missing on ${path}`).toBeTruthy();
  return match[1];
}

function signIn(agent, email, password, extra = {}) {
  return csrfFor(agent, '/sign-in').then((token) =>
    agent.post('/sign-in').type('form').send({
      email, password, _csrf: token, ...extra,
    })
  );
}

// Registration is verify-first now: /register/details is only reachable with a
// signed OTP cookie. Mint one the same way routes/myReports.js does so the
// test can exercise the Staff gate directly.
function verifiedOtpCookie(email) {
  const b64 = Buffer.from(email, 'utf8').toString('base64url');
  const expires = Date.now() + 30 * 60 * 1000;
  const sig = hmac.sign(`otpstate.${b64}.register.verified.${expires}`);
  return `whereitis_otp=${b64}.register.verified.${expires}.${sig}`;
}

describe('public routes and security gates', () => {
  it('GET /health reports a live database', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('GET /sign-in keeps the nonce and Turnstile in the effective CSP', async () => {
    const res = await request(app).get('/sign-in');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/name="_csrf" value="[a-f0-9]+\.[a-f0-9]+"/);
    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("script-src 'self' 'nonce-");
    expect(csp).toContain('https://challenges.cloudflare.com');
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it('POST without a CSRF token is forbidden', async () => {
    const res = await request(app)
      .post('/sign-in')
      .type('form')
      .send({ email: 'nobody@example.com', password: 'WrongPassword123!' });
    expect(res.status).toBe(403);
    expect(res.text).toContain('form security token');
  });

  it('GET /reports escapes reflected user input', async () => {
    const res = await request(app).get('/reports?q=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).toContain('&lt;script&gt;');
  });

  it('POST /register/details with Staff but no valid code is rejected', async () => {
    const otpCookie = verifiedOtpCookie('test00099@my.cspc.edu.ph');
    const page = await request(app).get('/register/details').set('Cookie', otpCookie);
    expect(page.status).toBe(200);
    const token = page.text.match(/name="_csrf"\s+value="([^"]+)"/)[1];
    const csrfCookie = page.headers['set-cookie']
      .find((c) => c.startsWith('whereitis_csrf='))
      .split(';')[0];

    const res = await request(app)
      .post('/register/details')
      .set('Cookie', `${otpCookie}; ${csrfCookie}`)
      .type('form')
      .send({
        full_name: 'Test Student', role: 'staff', student_no: 'TEST-00099',
        email: 'test00099@my.cspc.edu.ph', password: 'StrongPass123!',
        password_confirm: 'StrongPass123!', agree: 'on', staff_code: 'wrong-code',
        _csrf: token,
      });
    expect(res.status).toBe(422);
    expect(res.text).toContain('Staff accounts need the access code');
  });
});

describe('authenticated routes', () => {
  it('a valid student sign-in redirects to /my-reports', async () => {
    const agent = request.agent(app);
    const res = await signIn(agent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    expect(res.status).toBe(303);
    expect(res.headers.location).toContain('/my-reports');
  });

  it('a signed-in student can open /my-reports', async () => {
    const agent = request.agent(app);
    await signIn(agent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const res = await agent.get('/my-reports');
    expect(res.status).toBe(200);
    expect(res.text).toContain('My Reports');
  });

  it('keeps read notifications in inbox history without counting them as unread', async () => {
    const [[user]] = await pool.execute(
      'SELECT id FROM users WHERE email = ? LIMIT 1',
      ['student.test@cspc.edu.ph']
    );
    const unreadBefore = await notificationModel.unreadCount(user.id);
    const body = 'Inbox read-state test ' + Math.random().toString(36).slice(2);
    const [result] = await pool.execute(
      `INSERT INTO notifications (user_id, type, body, link)
       VALUES (?, 'status_changed', ?, '/my-reports')`,
      [user.id, body]
    );

    try {
      expect((await notificationModel.listByUser(user.id)).some((n) => n.id === result.insertId)).toBe(true);
      await notificationModel.markRead(result.insertId, user.id);
      const history = await notificationModel.listByUser(user.id);
      expect(history.find((n) => n.id === result.insertId).is_read).toBe(1);
      expect(await notificationModel.unreadCount(user.id)).toBe(unreadBefore);
      const [[stored]] = await pool.execute(
        'SELECT is_read FROM notifications WHERE id = ? AND user_id = ?',
        [result.insertId, user.id]
      );
      expect(stored.is_read).toBe(1);

      const agent = request.agent(app);
      await signIn(agent, 'student.test@cspc.edu.ph', 'StudentPass123!');
      const inbox = await agent.get('/notifications');
      expect(inbox.status).toBe(200);
      expect(inbox.text).toContain('History');
      expect(inbox.text).toContain(body);
      expect(inbox.text).not.toContain(`data-read-url="/notifications/${result.insertId}/read"`);
    } finally {
      await pool.execute('DELETE FROM notifications WHERE id = ?', [result.insertId]);
    }
  });

  it('next=/admin cannot escalate a student into the admin area', async () => {
    const agent = request.agent(app);
    const res = await signIn(agent, 'student.test@cspc.edu.ph', 'StudentPass123!', { next: '/admin' });
    expect(res.status).toBe(303);
    expect(res.headers.location).toContain('/my-reports');
    expect(res.headers.location).not.toContain('/admin');
  });

  it('a student cannot read the admin dashboard', async () => {
    const agent = request.agent(app);
    await signIn(agent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const res = await agent.get('/admin');
    expect([303, 404]).toContain(res.status);
    expect(res.text || '').not.toContain('Admin dashboard');
  });

  it('POST /sign-out with a CSRF token ends the session', async () => {
    const agent = request.agent(app);
    await signIn(agent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const token = await csrfFor(agent, '/my-reports');
    const out = await agent.post('/sign-out').type('form').send({ _csrf: token });
    expect(out.status).toBe(303);
    const after = await agent.get('/my-reports');
    expect(after.status).toBe(303);
    expect(after.headers.location).toContain('/sign-in');
  });
});
