// Regression: "Ask WhereITis" always said "Something went wrong".
// Cause: the browser's fetch() POST to /api/assistant/chat carried no CSRF token, so
// middleware/csrf.js answered 403 (an HTML page) and the widget could not read it.
// Fix: partials/head.ejs exposes the token in <meta name="csrf-token"> and
// public/js/csrf-fetch.js sends it as X-CSRF-Token on same-origin POSTs.
//
// The AI provider is stubbed, so this test never touches the network or a real key.
process.env.GROQ_API_KEY = 'test-key-not-real';

const request = require('supertest');
const app = require('../../app');
const { pool } = require('../../db');

const realFetch = globalThis.fetch;

beforeAll(() => {
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('api.groq.com')) {
      return new Response(JSON.stringify({
        choices: [{ message: { role: 'assistant', content: 'Open the Reports page to file a lost item.' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return realFetch(url, opts);
  };
});
afterAll(async () => { globalThis.fetch = realFetch; await pool.end(); });

const MSG = { messages: [{ role: 'user', content: 'how do I report a lost item?' }] };

describe('assistant chat + CSRF', () => {
  it('every page exposes a csrf-token meta tag and loads the fetch helper', async () => {
    const page = await request(app).get('/sign-in');
    expect(page.text).toMatch(/<meta name="csrf-token" content="[a-f0-9]+\.[a-f0-9]+"/);
    expect(page.text).toContain('/js/csrf-fetch.js');
  });

  it('rejects a chat POST that has no token (protection still on)', async () => {
    const res = await request(app).post('/api/assistant/chat').send(MSG);
    expect(res.status).toBe(403);
  });

  it('answers a chat POST that sends the token header, like the browser now does', async () => {
    const agent = request.agent(app);
    const page = await agent.get('/sign-in');
    const token = page.text.match(/name="csrf-token" content="([^"]+)"/)[1];
    const res = await agent.post('/api/assistant/chat').set('X-CSRF-Token', token).send(MSG);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true });
    expect(res.body.reply).toMatch(/Reports page/);
  });
});
