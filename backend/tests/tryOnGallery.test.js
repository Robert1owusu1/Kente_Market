// FILE LOCATION: backend/tests/tryOnGallery.test.js
// DESCRIPTION: Try-on gallery (Phase 4, Step 13) over real HTTP. Privacy is
//   the point of this suite:
//     - only the owner can share, only with explicit consent, only a
//       succeeded + unexpired result;
//     - nothing is public before an admin approves it;
//     - the public never sees the customer's email or surname;
//     - withdraw / reject delete the stored copy;
//     - orphaned files (deleted accounts) are swept.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

process.env.EMAIL_DISABLED = '1';
process.env.REDIS_URL = '';
process.env.JWT_SECRET ||= 'gallery-secret-for-tests-only-not-a-key';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tryon-gallery-test-'));
process.env.AI_TRYON_RESULT_DIR = path.join(TMP, 'results');
process.env.TRYON_GALLERY_DIR = path.join(TMP, 'gallery');

let pool = null;
let dbAvailable = true;
try { pool = (await import('../config/db.js')).default; await pool.query('SELECT 1'); } catch { dbAvailable = false; }

const TS = Date.now();
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...crypto.randomBytes(64), 0xff, 0xd9]);
const fx = { ownerId: null, otherId: null, adminId: null, productId: null, jobs: {} };
const tokens = {};
let server = null;

const api = async (method, p, { token, body } = {}) => {
  const res = await fetch(`${server.baseUrl}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Cookie: `jwt=${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null; try { json = JSON.parse(buf.toString()); } catch { /* binary */ }
  return { status: res.status, body: json, raw: buf, headers: res.headers };
};

const galleryFiles = () => { try { return fs.readdirSync(process.env.TRYON_GALLERY_DIR).filter((f) => f.endsWith('.jpg')); } catch { return []; } };

/** A finished try-on job for `userId` with a result file on disk. */
const makeJob = async (userId, { status = 'succeeded', expired = false } = {}) => {
  const id = crypto.randomUUID();
  await pool.query(
    `INSERT INTO ai_tryon_jobs (id, userId, productId, provider, idempotencyKey, status, consentAt, deadlineAt, completedAt, expiresAt, resultKey)
     VALUES (?, ?, ?, 'mock', ?, ?, NOW(), DATE_ADD(NOW(), INTERVAL 10 MINUTE), NOW(), ${expired ? 'DATE_SUB(NOW(), INTERVAL 1 MINUTE)' : 'DATE_ADD(NOW(), INTERVAL 1 DAY)'}, ?)`,
    [id, userId, fx.productId, `k-${id}`, status, `${id}.jpg`]
  );
  const store = (await import('../Services/tryOn/resultStore.js')).default;
  await store.put(id, JPEG);
  return id;
};

describe('try-on gallery', { skip: !dbAvailable }, () => {
  before(async () => {
    const User = (await import('../models/usersModel.js')).default;
    const mk = (first, last, role) => User.create({ firstName: first, lastName: last, email: `gallery-${first.toLowerCase()}-${TS}@example.com`, password: 'Test1234x', role, legalConsentAccepted: true });
    const owner = await mk('Akosua', 'Mensah', 'customer');
    const other = await mk('Kwame', 'Other', 'customer');
    const adm = await mk('Gal', 'Admin', 'admin');
    fx.ownerId = owner.id; fx.otherId = other.id; fx.adminId = adm.id;
    const { signUserToken } = await import('../utils/generateToken.js');
    tokens.owner = signUserToken(owner); tokens.other = signUserToken(other); tokens.admin = signUserToken(adm);

    const [p] = await pool.query(`INSERT INTO product (title,img,price,category,approvalStatus,stock) VALUES (?, 'g.jpg', 100, 'kente', 'approved', 5)`, [`Gallery Kente ${TS}`]);
    fx.productId = p.insertId; // platform product (vendorId NULL) — always visible

    fx.jobs.a = await makeJob(fx.ownerId);
    fx.jobs.b = await makeJob(fx.ownerId);
    fx.jobs.expired = await makeJob(fx.ownerId, { expired: true });
    fx.jobs.failed = await makeJob(fx.ownerId, { status: 'failed' });

    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    const { tryOnGalleryRouter, adminTryOnGalleryRouter } = await import('../routes/tryOnGalleryRoutes.js');
    const { startServer } = await import('./helpers/httpHarness.js');
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/tryon-gallery', tryOnGalleryRouter);
    app.use('/api/admin/tryon-gallery', adminTryOnGalleryRouter);
    app.use((err, req, res, next) => { void next; res.status(res.statusCode >= 400 ? res.statusCode : 500).json({ message: err.message }); });
    server = await startServer(app);
  });

  after(async () => {
    if (server) await server.close();
    if (pool) {
      await pool.query(`DELETE FROM tryon_gallery_posts WHERE productId = ?`, [fx.productId]).catch(() => {});
      await pool.query(`DELETE FROM ai_tryon_jobs WHERE productId = ?`, [fx.productId]).catch(() => {});
      await pool.query(`DELETE FROM product WHERE id = ?`, [fx.productId]).catch(() => {});
      for (const id of [fx.ownerId, fx.otherId, fx.adminId]) if (id) await pool.query('DELETE FROM users WHERE id = ?', [id]).catch(() => {});
      await pool.end().catch(() => {});
    }
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  test('sharing requires login, explicit consent, ownership and a live result', async () => {
    assert.equal((await api('POST', '/api/tryon-gallery', { body: { jobId: fx.jobs.a, consent: true } })).status, 401);
    assert.equal((await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.a } })).status, 400, 'no consent');
    assert.equal((await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.a, consent: 'yes' } })).status, 400, 'consent must be literally true');
    const stranger = await api('POST', '/api/tryon-gallery', { token: tokens.other, body: { jobId: fx.jobs.a, consent: true } });
    assert.ok(stranger.status >= 400 && stranger.status < 500, `someone else's try-on must not be shareable (got ${stranger.status})`);
    assert.ok((await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.expired, consent: true } })).status >= 400, 'expired result');
    assert.ok((await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.failed, consent: true } })).status >= 400, 'failed job');
    assert.equal(galleryFiles().length, 0, 'no copy is stored by a refused share');
  });

  test('a shared post is pending, invisible to the public until approved', async () => {
    const r = await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.a, consent: true, caption: 'Wedding look' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    fx.postA = r.body.id;
    assert.equal(r.body.status, 'pending');
    assert.equal(r.body.displayName, 'Akosua M.', 'first name + last initial only');
    assert.equal(galleryFiles().length, 1);

    assert.equal((await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.a, consent: true } })).status, 409, 'one post per try-on');

    const pub = await api('GET', `/api/tryon-gallery?productId=${fx.productId}`);
    assert.equal(pub.body.length, 0);
    assert.equal((await api('GET', `/api/tryon-gallery/${fx.postA}/image`)).status, 404, 'pending image is not public');
    const mine = await api('GET', '/api/tryon-gallery/mine', { token: tokens.owner });
    assert.ok(mine.body.some((p) => p.id === fx.postA && p.status === 'pending'));
  });

  test('admin-only moderation; approval publishes without exposing private details', async () => {
    assert.ok([401, 403].includes((await api('GET', '/api/admin/tryon-gallery', { token: tokens.owner })).status));
    assert.ok([401, 403].includes((await api('PUT', `/api/admin/tryon-gallery/${fx.postA}`, { token: tokens.owner, body: { action: 'approve' } })).status));

    const queue = await api('GET', '/api/admin/tryon-gallery?status=pending', { token: tokens.admin });
    assert.ok(queue.body.some((p) => p.id === fx.postA));
    const preview = await api('GET', `/api/admin/tryon-gallery/${fx.postA}/image`, { token: tokens.admin });
    assert.equal(preview.status, 200);
    assert.ok(preview.raw.equals(JPEG), 'admin preview is the shared image');

    assert.equal((await api('PUT', `/api/admin/tryon-gallery/${fx.postA}`, { token: tokens.admin, body: { action: 'approve' } })).status, 200);

    const pub = await api('GET', `/api/tryon-gallery?productId=${fx.productId}`);
    assert.equal(pub.body.length, 1);
    const post = pub.body[0];
    assert.equal(post.displayName, 'Akosua M.');
    assert.equal(post.caption, 'Wedding look');
    const json = JSON.stringify(pub.body);
    assert.ok(!json.includes('@'), 'no email in public payload');
    assert.ok(!json.includes('Mensah'), 'no surname in public payload');
    assert.ok(!('userId' in post) && !('jobId' in post), 'no internal ids');
    const img = await api('GET', post.imageUrl);
    assert.equal(img.status, 200);
    assert.ok(img.raw.equals(JPEG));
    assert.match(img.headers.get('content-type'), /image\/jpeg/);
  });

  test('withdrawing removes the post and deletes the stored copy', async () => {
    const before = galleryFiles().length;
    assert.equal((await api('DELETE', `/api/tryon-gallery/${fx.postA}`, { token: tokens.other })).status, 404, 'cannot withdraw someone else\'s post');
    assert.equal((await api('DELETE', `/api/tryon-gallery/${fx.postA}`, { token: tokens.owner })).status, 200);
    assert.equal(galleryFiles().length, before - 1);
    assert.equal((await api('GET', `/api/tryon-gallery/${fx.postA}/image`)).status, 404);
    assert.equal((await api('GET', `/api/tryon-gallery?productId=${fx.productId}`)).body.length, 0);
  });

  test('rejecting deletes the copy; a rejected post cannot be approved later', async () => {
    const r = await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.b, consent: true } });
    assert.equal(r.status, 201);
    const n = galleryFiles().length;
    assert.equal((await api('PUT', `/api/admin/tryon-gallery/${r.body.id}`, { token: tokens.admin, body: { action: 'reject', reason: 'Blurry photo' } })).status, 200);
    assert.equal(galleryFiles().length, n - 1);
    assert.equal((await api('PUT', `/api/admin/tryon-gallery/${r.body.id}`, { token: tokens.admin, body: { action: 'approve' } })).status, 404);
    const mine = await api('GET', '/api/tryon-gallery/mine', { token: tokens.owner });
    const p = mine.body.find((x) => x.id === r.body.id);
    assert.equal(p.status, 'rejected');
    assert.equal(p.rejectReason, 'Blurry photo', 'customer sees why');
  });

  test('orphaned gallery files are swept; referenced ones are kept', async () => {
    const { sweepOrphanGalleryImages, galleryDir } = await import('../Services/tryOn/galleryService.js');
    // A live post's file + an orphan file, both aged past the 10-minute guard.
    const r = await api('POST', '/api/tryon-gallery', { token: tokens.owner, body: { jobId: fx.jobs.a, consent: true } });
    assert.equal(r.status, 201, 'a withdrawn try-on can be shared again');
    const orphan = path.join(galleryDir(), `${crypto.randomUUID()}.jpg`);
    fs.writeFileSync(orphan, JPEG);
    const old = new Date(Date.now() - 60 * 60 * 1000);
    for (const f of galleryFiles()) fs.utimesSync(path.join(galleryDir(), f), old, old);

    const removed = await sweepOrphanGalleryImages();
    assert.equal(removed, 1);
    assert.ok(!fs.existsSync(orphan));
    assert.equal(galleryFiles().length, 1, 'the live post\'s image is kept');
  });
});
