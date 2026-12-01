process.env.GOOGLE_CLIENT_ID = 'google-auth-test-client.apps.googleusercontent.com';

const request = require('supertest');
const app = require('../../app');
const { pool } = require('../../db');
const userModel = require('../../models/userModel');

const email = 'google-auth-flow@my.cspc.edu.ph';
const localPassword = 'marble comet harbor 58!';

beforeEach(() => {
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    json: async () => ({
      aud: process.env.GOOGLE_CLIENT_ID,
      iss: 'https://accounts.google.com',
      exp: String(Math.floor(Date.now() / 1000) + 3600),
      email_verified: 'true',
      email,
      name: 'Google Flow Test',
    }),
  }));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await pool.execute('DELETE FROM users WHERE email = ?', [email]);
  await pool.end();
});

describe('Google account password setup', () => {
  it('requires a separate WhereITis password and then enables email/password sign-in', async () => {
    const agent = request.agent(app);
    const registerPage = await agent.get('/register');
    expect(registerPage.status).toBe(200);
    const csrf = registerPage.text.match(/<meta name="csrf-token" content="([^"]+)"/);
    expect(csrf).toBeTruthy();

    const googleSignIn = await agent
      .post('/auth/google')
      .set('X-CSRF-Token', csrf[1])
      .send({ credential: 'test-google-id-token', next: '/my-reports' });
    expect(googleSignIn.status).toBe(200);
    expect(googleSignIn.body).toEqual({
      ok: true,
      redirect: '/set-password?next=%2Fmy-reports',
    });

    const user = await userModel.findByEmail(email);
    expect(user).toBeTruthy();
    expect(await userModel.needsPasswordSetup(user.id)).toBe(true);

    const existingGoogleSignIn = await agent
      .post('/auth/google')
      .set('X-CSRF-Token', csrf[1])
      .send({ credential: 'test-google-id-token' });
    expect(existingGoogleSignIn.status).toBe(200);
    expect(existingGoogleSignIn.body.redirect).toBe(googleSignIn.body.redirect);

    const setupPage = await agent.get(googleSignIn.body.redirect);
    expect(setupPage.status).toBe(200);
    expect(setupPage.text).toContain('Create a WhereITis password');
    expect(setupPage.text).toContain('separate from your Google password');
    const formToken = setupPage.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(formToken).toBeTruthy();

    const savedPassword = await agent
      .post('/set-password')
      .type('form')
      .send({
        _csrf: formToken[1],
        password: localPassword,
        password_confirm: localPassword,
        next: '/my-reports',
      });
    expect(savedPassword.status).toBe(303);
    expect(savedPassword.headers.location).toContain('/my-reports?flash=ok:');
    expect(await userModel.needsPasswordSetup(user.id)).toBe(false);
    expect(await userModel.verifyPassword(email, localPassword)).toMatchObject({
      user: { id: user.id, email },
      legacy: false,
    });

    const otherDevice = request.agent(app);
    const signInPage = await otherDevice.get('/sign-in');
    const signInCsrf = signInPage.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(signInCsrf).toBeTruthy();
    const passwordSignIn = await otherDevice
      .post('/sign-in')
      .type('form')
      .send({ email, password: localPassword, _csrf: signInCsrf[1] });
    expect(passwordSignIn.status).toBe(303);
    expect(passwordSignIn.headers.location).toContain('/my-reports?flash=ok:Signed%20in');

    const returningGoogleSignIn = await agent
      .post('/auth/google')
      .set('X-CSRF-Token', csrf[1])
      .send({ credential: 'test-google-id-token' });
    expect(returningGoogleSignIn.status).toBe(200);
    expect(returningGoogleSignIn.body.redirect).toBe('/my-reports');
  });
});
