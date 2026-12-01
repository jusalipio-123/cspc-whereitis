// Vitest globals (describe/it/expect/afterAll) are enabled in vitest.config.js.
const request = require('supertest');
const app = require('../../app');
const { pool } = require('../../db');
const hmac = require('../../lib/hmac');
const notificationModel = require('../../models/notificationModel');
const categoryModel = require('../../models/categoryModel');
const locationModel = require('../../models/locationModel');
const userModel = require('../../models/userModel');

const registrationEmails = [];

afterAll(async () => {
  for (const email of registrationEmails) {
    await pool.execute('DELETE FROM users WHERE email = ?', [email]);
  }
  await pool.end();
});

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
    expect(res.text).not.toContain('<body class="staff-queue-page">');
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

  it('assigns student or teacher role from the verified email, ignoring a submitted role', async () => {
    async function register(email, studentNo, submittedRole) {
      registrationEmails.push(email);
      const otpCookie = verifiedOtpCookie(email);
      const page = await request(app).get('/register/details').set('Cookie', otpCookie);
      expect(page.status).toBe(200);
      expect(page.text).not.toMatch(/<select[^>]+name="role"/);
      expect(page.text).not.toContain('name="staff_code"');
      const token = page.text.match(/name="_csrf"\s+value="([^"]+)"/)[1];
      const csrfCookie = page.headers['set-cookie']
        .find((c) => c.startsWith('whereitis_csrf='))
        .split(';')[0];

      const res = await request(app)
        .post('/register/details')
        .set('Cookie', `${otpCookie}; ${csrfCookie}`)
        .type('form')
        .send({
          full_name: 'Test Registration',
          role: submittedRole,
          student_no: studentNo,
          email,
          password: 'StrongPass123!',
          password_confirm: 'StrongPass123!',
          agree: 'on',
          staff_code: 'forged-staff-code',
          _csrf: token,
        });
      expect(res.status).toBe(303);
      const [[user]] = await pool.execute('SELECT role FROM users WHERE email = ?', [email]);
      return user.role;
    }

    const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    expect(await register(`student-${suffix}@my.cspc.edu.ph`, `STU-${suffix}`, 'staff')).toBe('user');
    expect(await register(`teacher-${suffix}@cspc.edu.ph`, `TCH-${suffix}`, 'user')).toBe('teacher');

    const googleEmail = `google-teacher-${suffix}@cspc.edu.ph`;
    registrationEmails.push(googleEmail);
    const googleTeacher = await userModel.createGoogleUser({
      student_no: `GOO-${suffix}`,
      full_name: 'Google Teacher',
      email: googleEmail,
    });
    expect(googleTeacher.role).toBe('teacher');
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

describe('admin lookup management', () => {
  it('validates lookup edits, preserves location visibility, and blocks deleting a used category', async () => {
    const agent = request.agent(app);
    const login = await signIn(agent, 'admin.test@cspc.edu.ph', 'AdminPass123!');
    expect(login.status).toBe(303);
    const queuePage = await agent.get('/admin/staff');
    expect(queuePage.status).toBe(200);
    expect(queuePage.text).toContain('<body class="staff-queue-page">');
    expect(queuePage.text).toContain('Use this queue to finish guest turn-ins and resolve ownership claims.');
    expect(queuePage.text).toContain('Handoffs awaiting receipt');
    expect(queuePage.text).toContain('Claims on guest reports');
    expect(queuePage.text).toContain('Found items held over 60 days');

    const suffix = Date.now().toString(36);
    const category = await categoryModel.create({
      name: 'Lookup test ' + suffix,
      slug: 'lookup-test-' + suffix,
      icon_key: null,
      sort_order: 2,
    });
    const location = await locationModel.create({
      name: 'Lookup location ' + suffix,
      zone: 'Test zone',
      is_public: false,
    });
    let reportId = null;

    try {
      const categoryEdit = await agent.get('/admin/categories/' + category.id + '/edit');
      expect(categoryEdit.status).toBe(200);
      const invalidCategory = await agent
        .post('/admin/categories/' + category.id + '/edit')
        .type('form')
        .send({ name: category.name, slug: 'Bad Slug', icon_key: '', sort_order: '2', _csrf: csrfToken(categoryEdit) });
      expect(invalidCategory.status).toBe(422);
      expect(invalidCategory.text).toContain('Slug must be lowercase');

      const validCategory = await agent
        .post('/admin/categories/' + category.id + '/edit')
        .type('form')
        .send({
          name: category.name + ' Updated',
          slug: 'lookup-updated-' + suffix,
          icon_key: 'box',
          sort_order: '3',
          _csrf: csrfToken(categoryEdit),
        });
      expect(validCategory.status).toBe(303);
      expect((await categoryModel.findById(category.id)).slug).toBe('lookup-updated-' + suffix);

      const [[admin]] = await pool.execute(
        'SELECT id FROM users WHERE email = ? LIMIT 1',
        ['admin.test@cspc.edu.ph']
      );
      const [report] = await pool.execute(
        `INSERT INTO reports
           (reference_no, user_id, submitter_type, kind, category_id, location_id, title, description, occurred_on)
         VALUES (?, ?, 'registered', 'lost', ?, ?, 'Lookup test item', 'A test report for category usage.', CURDATE())`,
        ['L' + Date.now().toString(36).toUpperCase(), admin.id, category.id, location.id]
      );
      reportId = report.insertId;

      const categoriesPage = await agent.get('/admin/categories');
      expect(categoriesPage.status).toBe(200);
      expect(categoriesPage.text).not.toContain('<body class="staff-queue-page">');
      expect(categoriesPage.text).toContain('1 report');
      expect(categoriesPage.text).toContain('In use');
      expect(categoriesPage.text).toContain(`href="/admin/categories/${category.id}/edit"`);

      const deleteCategory = await agent
        .post('/admin/categories/' + category.id + '/delete')
        .type('form')
        .send({ _csrf: csrfToken(categoriesPage) });
      expect(deleteCategory.status).toBe(303);
      expect(deleteCategory.headers.location).toContain('flash=err:');
      expect(await categoryModel.findById(category.id)).not.toBeNull();

      const locationsPage = await agent.get('/admin/locations');
      expect(locationsPage.status).toBe(200);
      expect(locationsPage.text).toContain(`href="/admin/locations/${location.id}/edit">Edit details</a>`);
      const locationEdit = await agent.get('/admin/locations/' + location.id + '/edit');
      expect(locationEdit.status).toBe(200);
      const updateLocation = await agent
        .post('/admin/locations/' + location.id + '/edit')
        .type('form')
        .send({
          name: location.name + ' Updated',
          zone: 'Updated zone',
          _csrf: csrfToken(locationEdit),
        });
      expect(updateLocation.status).toBe(303);
      const updatedLocation = await locationModel.findById(location.id);
      expect(updatedLocation).toMatchObject({
        name: location.name + ' Updated',
        zone: 'Updated zone',
        is_public: 0,
      });

      const [[otherCategory]] = await pool.execute(
        'SELECT id FROM categories WHERE is_other = 1 LIMIT 1'
      );
      const protectedCategory = await agent.get('/admin/categories/' + otherCategory.id + '/edit');
      expect(protectedCategory.status).toBe(303);
      const deleteOtherCategory = await agent
        .post('/admin/categories/' + otherCategory.id + '/delete')
        .type('form')
        .send({ _csrf: csrfToken(categoriesPage) });
      expect(deleteOtherCategory.status).toBe(303);
      expect(await categoryModel.findById(otherCategory.id)).not.toBeNull();
    } finally {
      if (reportId) await pool.execute('DELETE FROM reports WHERE id = ?', [reportId]);
      await categoryModel.remove(category.id);
      await locationModel.remove(location.id);
    }
  });
});

function csrfToken(response) {
  const match = response.text.match(/name="_csrf"\s+value="([^"]+)"/);
  expect(match, 'CSRF input missing from rendered form').toBeTruthy();
  return match[1];
}
