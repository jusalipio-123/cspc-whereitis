// Vitest globals (describe/it/expect/afterAll) are enabled in vitest.config.js.
const request = require('supertest');
const app = require('../../app');
const { pool } = require('../../db');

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

describe('public routes and security gates', () => {
  it('GET /health reports a live database', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up' });
  });

  it('GET /sign-in renders a CSRF input and a CSP nonce', async () => {
    const res = await request(app).get('/sign-in');
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/name="_csrf" value="[a-f0-9]+\.[a-f0-9]+"/);
    expect(res.headers['content-security-policy']).toContain("script-src 'self' 'nonce-");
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

  it('POST /register with Staff but no valid code is rejected', async () => {
    const agent = request.agent(app);
    const token = await csrfFor(agent, '/register');
    const res = await agent.post('/register').type('form').send({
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
