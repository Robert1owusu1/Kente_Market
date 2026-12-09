// FILE LOCATION: backend/tests/museum.test.js
// DESCRIPTION: Kente Museum exhibits (Phase 4, Step 12) over real HTTP:
//   drafts stay hidden, publishing exposes an exhibit + its "shop this
//   pattern" products (with the vendor-visibility guard), admin writes are
//   admin-only, image URLs are restricted, slugs are unique, and an admin edit
//   is visible at once despite the public 60s cache.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.EMAIL_DISABLED = '1';
process.env.REDIS_URL = '';
process.env.JWT_SECRET ||= 'museum-secret-for-tests-only-not-a-key';

let pool = null;
let dbAvailable = true;
try { pool = (await import('../config/db.js')).default; await pool.query('SELECT 1'); } catch { dbAvailable = false; }

const TS = Date.now();
const PATTERN = `Test Pattern ${TS}`;
const fx = { adminId: null, customerId: null, vendorUserId: null, vendorRowId: null, hiddenVendorUserId: null, hiddenVendorRowId: null, productIds: [], exhibitIds: [] };
let server = null;
let adminToken = null;
let customerToken = null;

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${server.baseUrl}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: `jwt=${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body: json };
};

describe('Kente Museum exhibits', { skip: !dbAvailable }, () => {
  before(async () => {
    const User = (await import('../models/usersModel.js')).default;
    const adminUser = await User.create({ firstName: 'Mus', lastName: 'Admin', email: `museum-admin-${TS}@example.com`, password: 'Test1234x', role: 'admin', legalConsentAccepted: true });
    const customer = await User.create({ firstName: 'Mus', lastName: 'Cust', email: `museum-cust-${TS}@example.com`, password: 'Test1234x', role: 'customer', legalConsentAccepted: true });
    fx.adminId = adminUser.id; fx.customerId = customer.id;
    const { signUserToken } = await import('../utils/generateToken.js');
    adminToken = signUserToken(adminUser);
    customerToken = signUserToken(customer);

    // One visible vendor product + one from a suspended vendor, both in PATTERN.
    for (const [key, status] of [['vendor', 'approved'], ['hiddenVendor', 'suspended']]) {
      const [u] = await pool.query(`INSERT INTO users (firstName,lastName,email,password,role) VALUES ('W','V',?, 'x','vendor')`, [`museum-${key}-${TS}@t.local`]);
      const [v] = await pool.query(`INSERT INTO vendors (userId, businessName, status, platformFeeRate, originVerified) VALUES (?, ?, ?, 0.1, 1)`, [u.insertId, `${key} looms`, status]);
      fx[`${key}UserId`] = u.insertId; fx[`${key}RowId`] = v.insertId;
      const [p] = await pool.query(`INSERT INTO product (title,img,price,category,vendorId,approvalStatus,stock,patternName) VALUES (?, 'm.jpg', 100, 'kente', ?, 'approved', 3, ?)`, [`${key} piece ${TS}`, u.insertId, PATTERN]);
      fx.productIds.push(p.insertId);
    }

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { museumRouter, adminMuseumRouter } = await import('../routes/museumRoutes.js');
    const { startServer } = await import('./helpers/httpHarness.js');
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/museum', museumRouter);
    app.use('/api/admin/museum', adminMuseumRouter);
    app.use((err, req, res, next) => { void next; res.status(res.statusCode >= 400 ? res.statusCode : 500).json({ message: err.message }); });
    server = await startServer(app);
  });

  after(async () => {
    if (server) await server.close();
    if (!pool) return;
    for (const id of fx.exhibitIds) await pool.query('DELETE FROM museum_exhibits WHERE id = ?', [id]).catch(() => {});
    await pool.query('DELETE FROM museum_exhibits WHERE slug LIKE ?', [`%-${TS}%`]).catch(() => {});
    for (const id of fx.productIds) await pool.query('DELETE FROM product WHERE id = ?', [id]).catch(() => {});
    for (const id of [fx.vendorRowId, fx.hiddenVendorRowId]) if (id) await pool.query('DELETE FROM vendors WHERE id = ?', [id]).catch(() => {});
    for (const id of [fx.adminId, fx.customerId, fx.vendorUserId, fx.hiddenVendorUserId]) if (id) await pool.query('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
    await pool.end().catch(() => {});
  });

  test('admin endpoints reject anonymous users and customers', async () => {
    assert.equal((await api('GET', '/api/admin/museum/exhibits')).status, 401);
    const asCustomer = await api('POST', '/api/admin/museum/exhibits', { token: customerToken, body: { title: 'x' } });
    assert.ok([401, 403].includes(asCustomer.status), `customer got ${asCustomer.status}`);
  });

  test('a draft is visible to admins only; publishing exposes it with its pattern products', async () => {
    const created = await api('POST', '/api/admin/museum/exhibits', {
      token: adminToken,
      body: { title: `Gold Dust ${TS}`, patternName: PATTERN, meaning: 'Gold dust', history: 'A story.', isPublished: false },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    fx.exhibitIds.push(created.body.id);
    const slug = created.body.slug;
    assert.equal(slug, `gold-dust-${TS}`);

    // Prime the public cache while it is still a draft.
    assert.equal((await api('GET', `/api/museum/exhibits/${slug}`)).status, 404);
    const listBefore = await api('GET', '/api/museum/exhibits');
    assert.ok(!listBefore.body.some((e) => e.slug === slug), 'drafts are not public');
    const adminList = await api('GET', '/api/admin/museum/exhibits', { token: adminToken });
    assert.ok(adminList.body.some((e) => e.slug === slug && !e.isPublished));

    const pub = await api('PUT', `/api/admin/museum/exhibits/${created.body.id}`, { token: adminToken, body: { isPublished: true } });
    assert.equal(pub.status, 200);
    assert.ok(pub.body.publishedAt, 'first publish is time-stamped');

    // Visible immediately (cache busted on write).
    const listAfter = await api('GET', '/api/museum/exhibits');
    assert.ok(listAfter.body.some((e) => e.slug === slug), 'published exhibit is listed');
    const detail = await api('GET', `/api/museum/exhibits/${slug}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.meaning, 'Gold dust');
    const titles = detail.body.products.map((p) => p.title);
    assert.ok(titles.includes(`vendor piece ${TS}`), 'shop-this-pattern lists the visible vendor product');
    assert.ok(!titles.includes(`hiddenVendor piece ${TS}`), 'a suspended vendor\'s product is not shown');
  });

  test('slugs are unique and validation rejects bad input', async () => {
    const a = await api('POST', '/api/admin/museum/exhibits', { token: adminToken, body: { title: `Twin ${TS}` } });
    const b = await api('POST', '/api/admin/museum/exhibits', { token: adminToken, body: { title: `Twin ${TS}` } });
    fx.exhibitIds.push(a.body.id, b.body.id);
    assert.equal(a.body.slug, `twin-${TS}`);
    assert.equal(b.body.slug, `twin-${TS}-2`);

    assert.equal((await api('POST', '/api/admin/museum/exhibits', { token: adminToken, body: { meaning: 'no title' } })).status, 400);
    const badImg = await api('POST', '/api/admin/museum/exhibits', { token: adminToken, body: { title: `Img ${TS}`, image: 'javascript:alert(1)' } });
    assert.equal(badImg.status, 400);
    const okImg = await api('POST', '/api/admin/museum/exhibits', { token: adminToken, body: { title: `Img ok ${TS}`, image: '/uploads/kente.jpg' } });
    assert.equal(okImg.status, 201);
    fx.exhibitIds.push(okImg.body.id);
  });

  test('delete removes the exhibit from the public site', async () => {
    const c = await api('POST', '/api/admin/museum/exhibits', { token: adminToken, body: { title: `Gone ${TS}`, isPublished: true } });
    assert.equal(c.status, 201);
    assert.equal((await api('GET', `/api/museum/exhibits/${c.body.slug}`)).status, 200);
    assert.equal((await api('DELETE', `/api/admin/museum/exhibits/${c.body.id}`, { token: adminToken })).status, 200);
    assert.equal((await api('GET', `/api/museum/exhibits/${c.body.slug}`)).status, 404);
  });
});
