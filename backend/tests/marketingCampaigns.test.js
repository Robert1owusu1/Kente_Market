// FILE LOCATION: backend/tests/marketingCampaigns.test.js
// DESCRIPTION: Email marketing hub (Phase 4, Step 14). SMTP is replaced by a
//   capture function — no real email is ever sent. Covers: admin-only access,
//   validation (no unsafe links), escaping of admin text, unsubscribe link +
//   header in every email, one email per subscriber, unsubscribed people are
//   skipped (also mid-send), sent campaigns are frozen, and a send interrupted
//   by a restart resumes without emailing anyone twice.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.EMAIL_DISABLED = '1';
process.env.REDIS_URL = '';
process.env.CAMPAIGN_SEND_GAP_MS = '0';
process.env.JWT_SECRET ||= 'marketing-secret-for-tests-only-not-a-key';

let pool = null;
let dbAvailable = true;
try { pool = (await import('../config/db.js')).default; await pool.query('SELECT 1'); } catch { dbAvailable = false; }

const svc = await import('../Services/marketingCampaignService.js');
const TS = Date.now();
const SUBS = [0, 1, 2].map((i) => `mkt-${i}-${TS}@example.com`);
const UNSUB = `mkt-gone-${TS}@example.com`;
const fx = { adminId: null, customerId: null, campaignIds: [] };
const tokens = {};
let server = null;
let outbox = [];

const api = async (method, p, { token, body } = {}) => {
  const res = await fetch(`${server.baseUrl}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: `jwt=${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, body: json, text };
};
/** Emails captured for THIS test's addresses only (the DB may hold real subscribers). */
const ours = () => outbox.filter((m) => m.to.endsWith(`-${TS}@example.com`));
const waitFor = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 25)); }
  return false;
};

describe('email marketing campaigns', { skip: !dbAvailable }, () => {
  before(async () => {
    svc.__setCampaignSenderForTests(async (to, subject, html, opts) => { outbox.push({ to, subject, html, headers: opts?.headers || {} }); return true; });
    for (const e of SUBS) await pool.query(`INSERT INTO subscribers (email, subscribed) VALUES (?, 1)`, [e]);
    await pool.query(`INSERT INTO subscribers (email, subscribed) VALUES (?, 0)`, [UNSUB]);

    const User = (await import('../models/usersModel.js')).default;
    const adm = await User.create({ firstName: 'Mkt', lastName: 'Admin', email: `mkt-admin-${TS}@t.local`, password: 'Test1234x', role: 'admin', legalConsentAccepted: true });
    const cust = await User.create({ firstName: 'Mkt', lastName: 'Cust', email: `mkt-cust-${TS}@t.local`, password: 'Test1234x', role: 'customer', legalConsentAccepted: true });
    fx.adminId = adm.id; fx.customerId = cust.id;
    const { signUserToken } = await import('../utils/generateToken.js');
    tokens.admin = signUserToken(adm); tokens.customer = signUserToken(cust);

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const routes = (await import('../routes/marketingRoutes.js')).default;
    const { startServer } = await import('./helpers/httpHarness.js');
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/admin/marketing', routes);
    app.use((err, req, res, next) => { void next; res.status(res.statusCode >= 400 ? res.statusCode : 500).json({ message: err.message }); });
    server = await startServer(app);
  });

  after(async () => {
    svc.__setCampaignSenderForTests(null);
    if (server) await server.close();
    if (!pool) return;
    for (const id of fx.campaignIds) await pool.query('DELETE FROM marketing_campaigns WHERE id = ?', [id]).catch(() => {});
    await pool.query(`DELETE FROM subscribers WHERE email LIKE ?`, [`mkt-%-${TS}@example.com`]).catch(() => {});
    for (const id of [fx.adminId, fx.customerId]) if (id) await pool.query('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
    await pool.end().catch(() => {});
  });

  test('admin-only', async () => {
    assert.equal((await api('GET', '/api/admin/marketing/campaigns')).status, 401);
    assert.ok([401, 403].includes((await api('POST', '/api/admin/marketing/campaigns', { token: tokens.customer, body: { subject: 'x', body: 'y' } })).status));
  });

  test('validation rejects missing text and unsafe links', async () => {
    const post = (body) => api('POST', '/api/admin/marketing/campaigns', { token: tokens.admin, body });
    assert.equal((await post({ body: 'no subject' })).status, 400);
    assert.equal((await post({ subject: 'no body' })).status, 400);
    assert.equal((await post({ subject: 's', body: 'b', ctaLabel: 'Go', ctaUrl: 'javascript:alert(1)' })).status, 400);
    assert.equal((await post({ subject: 's', body: 'b', ctaLabel: 'Go', ctaUrl: 'http://insecure.example' })).status, 400);
    assert.equal((await post({ subject: 's', body: 'b', image: 'data:image/png;base64,AAAA' })).status, 400);
  });

  test('admin text is escaped; every email has an unsubscribe link and header', async () => {
    const created = await api('POST', '/api/admin/marketing/campaigns', {
      token: tokens.admin,
      body: { subject: `New Adweneasa run ${TS}`, headline: 'Fresh <b>from</b> the loom', body: 'Para one <script>alert(1)</script>\n\nPara two', ctaLabel: 'Shop now', ctaUrl: '/products' },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    fx.campaignIds.push(created.body.id);
    fx.main = created.body.id;

    const preview = await api('GET', `/api/admin/marketing/campaigns/${fx.main}/preview`, { token: tokens.admin });
    assert.equal(preview.status, 200);
    assert.ok(!preview.text.includes('<script>alert(1)</script>'), 'raw script never reaches the email');
    assert.ok(preview.text.includes('&lt;script&gt;'), 'it is shown as text');
    assert.ok(!preview.text.includes('<b>from</b>'));
    assert.ok(preview.text.includes('/unsubscribe?email='), 'unsubscribe link present');
    assert.ok(/>Shop now</.test(preview.text) && preview.text.includes('/products'), 'button rendered with an absolute site link');

    outbox = [];
    const t = await api('POST', `/api/admin/marketing/campaigns/${fx.main}/test`, { token: tokens.admin, body: { to: `mkt-test-${TS}@example.com` } });
    assert.equal(t.status, 202, JSON.stringify(t.body));
    assert.ok(await waitFor(() => ours().length === 1), 'test email delivered after the response');
    assert.match(ours()[0].subject, /^\[TEST\]/);
    assert.match(ours()[0].headers['List-Unsubscribe'], /unsubscribe\?email=mkt-test-/);
  });

  test('send: one email per subscriber, unsubscribed skipped, then frozen', async () => {
    outbox = [];
    const sent = await api('POST', `/api/admin/marketing/campaigns/${fx.main}/send`, { token: tokens.admin });
    assert.equal(sent.status, 202, JSON.stringify(sent.body));
    assert.ok(await waitFor(async () => (await svc.getCampaign(fx.main)).status === 'sent'), 'send finishes');

    const to = ours().map((m) => m.to).sort();
    assert.deepEqual(to, [...SUBS].sort(), 'each current subscriber exactly once; unsubscribed never');
    for (const m of ours()) assert.ok(m.html.includes(`unsubscribe?email=${encodeURIComponent(m.to)}`), 'personal unsubscribe link');

    const c = await svc.getCampaign(fx.main);
    assert.ok(c.sentCount >= SUBS.length);
    assert.equal((await api('POST', `/api/admin/marketing/campaigns/${fx.main}/send`, { token: tokens.admin })).status, 409, 'cannot send twice');
    assert.equal((await api('PUT', `/api/admin/marketing/campaigns/${fx.main}`, { token: tokens.admin, body: { subject: 'changed' } })).status, 409, 'sent campaign is frozen');
    assert.equal((await api('DELETE', `/api/admin/marketing/campaigns/${fx.main}`, { token: tokens.admin })).status, 409);
  });

  test('an interrupted send resumes without re-sending, and skips people who unsubscribed', async () => {
    const c = await svc.createCampaign({ subject: `Resume ${TS}`, body: 'Hello' }, fx.adminId);
    fx.campaignIds.push(c.id);
    // Simulate a crash: deliveries snapshotted, first one already sent, process died.
    await pool.query(`UPDATE marketing_campaigns SET status = 'sending', recipientCount = 3 WHERE id = ?`, [c.id]);
    await pool.query(
      `INSERT INTO marketing_campaign_deliveries (campaignId, email, status) VALUES (?, ?, 'sent'), (?, ?, 'pending'), (?, ?, 'pending')`,
      [c.id, SUBS[0], c.id, SUBS[1], c.id, SUBS[2]]
    );
    await pool.query(`UPDATE subscribers SET subscribed = 0 WHERE email = ?`, [SUBS[2]]);

    outbox = [];
    await svc.resumeSendingCampaigns();
    assert.deepEqual(ours().map((m) => m.to), [SUBS[1]], 'only the still-pending, still-subscribed address');
    const after = await svc.getCampaign(c.id);
    assert.equal(after.status, 'sent');
    const [[skipped]] = await pool.query(`SELECT status FROM marketing_campaign_deliveries WHERE campaignId = ? AND email = ?`, [c.id, SUBS[2]]);
    assert.equal(skipped.status, 'skipped');

    outbox = [];
    await svc.resumeSendingCampaigns();
    assert.equal(ours().length, 0, 'running the resume job again sends nothing');
  });

  test('the test-email endpoint answers without waiting for a slow mail server', async () => {
    svc.__setCampaignSenderForTests(() => new Promise((r) => setTimeout(() => r(true), 3000)));
    try {
      const c = await svc.createCampaign({ subject: `Slow ${TS}`, body: 'Hi' }, fx.adminId);
      fx.campaignIds.push(c.id);
      const t0 = Date.now();
      const r = await api('POST', `/api/admin/marketing/campaigns/${c.id}/test`, { token: tokens.admin, body: { to: `mkt-slow-${TS}@example.com` } });
      assert.equal(r.status, 202);
      assert.ok(Date.now() - t0 < 1500, `answered in ${Date.now() - t0}ms despite a 3s SMTP`);
      assert.equal((await api('POST', `/api/admin/marketing/campaigns/${c.id}/test`, { token: tokens.admin, body: { to: 'not-an-email' } })).status, 400, 'validation still answers synchronously');
    } finally {
      svc.__setCampaignSenderForTests(async (to, subject, html, opts) => { outbox.push({ to, subject, html, headers: opts?.headers || {} }); return true; });
    }
  });

  test('refuses to send when email is not configured', async () => {
    svc.__setCampaignSenderForTests(null); // EMAIL_DISABLED=1 → not configured
    try {
      const c = await svc.createCampaign({ subject: `No smtp ${TS}`, body: 'Hi' }, fx.adminId);
      fx.campaignIds.push(c.id);
      const r = await api('POST', `/api/admin/marketing/campaigns/${c.id}/send`, { token: tokens.admin });
      assert.equal(r.status, 409);
      assert.match(r.body.message, /not set up/);
      assert.equal((await svc.getCampaign(c.id)).status, 'draft', 'still a draft; nobody marked failed');
    } finally {
      svc.__setCampaignSenderForTests(async (to, subject, html, opts) => { outbox.push({ to, subject, html, headers: opts?.headers || {} }); return true; });
    }
  });
});
