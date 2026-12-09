// @ts-check
// FILE LOCATION: backend/Services/tryOn/galleryService.js
// DESCRIPTION: Try-on gallery / UGC (Phase 4, Step 13).
//   Privacy rules, enforced here rather than in the UI:
//     - Only the owner of a SUCCEEDED, unexpired try-on can share it, and only
//       with explicit consent to public display.
//     - Sharing COPIES the image into a separate store under a random name;
//       the private result keeps its normal expiry.
//     - Nothing is public until an admin approves it.
//     - Withdraw (owner) or reject (admin) deletes the copy immediately.
//     - Public views show a first name + last initial, never an email.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import pool from '../../config/db.js';
import { readTryOnResult } from './tryOnJobService.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Gallery copies live apart from private results (whose sweeper deletes unknown files). */
export const galleryDir = () =>
  path.resolve(process.env.TRYON_GALLERY_DIR || path.join(__dirname, '..', '..', 'private', 'tryon-gallery'));

const fileFor = (/** @type {string} */ key) => {
  if (!UUID_RE.test(String(key))) throw new Error('invalid gallery image key');
  return path.join(galleryDir(), `${key}.jpg`);
};

export class GalleryError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) { super(message); this.status = status; }
}

const storeImage = async (/** @type {Buffer} */ bytes) => {
  const key = crypto.randomUUID();
  const finalPath = fileFor(key);
  await fs.promises.mkdir(path.dirname(finalPath), { recursive: true, mode: 0o700 });
  const tmp = `${finalPath}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, bytes, { mode: 0o600 });
  await fs.promises.rename(tmp, finalPath);
  return key;
};

export const deleteImage = async (/** @type {string|null} */ key) => {
  if (!key) return;
  await fs.promises.unlink(fileFor(key)).catch((err) => { if (err.code !== 'ENOENT') throw err; });
};

/** "Ama K." from a user row. */
export const publicName = (/** @type {{firstName?: string|null, lastName?: string|null}} */ u) => {
  const first = String(u?.firstName || '').trim().split(/\s+/)[0] || 'A customer';
  const initial = String(u?.lastName || '').trim().charAt(0);
  return (initial ? `${first} ${initial.toUpperCase()}.` : first).slice(0, 80);
};

/**
 * Share one of the caller's try-on results. Creates a PENDING post.
 * @param {{ userId: number, jobId: string, caption?: string|null, consent: boolean }} p
 */
export const sharePost = async ({ userId, jobId, caption, consent }) => {
  if (consent !== true) throw new GalleryError('Please confirm you agree to your photo being shown publicly.', 400);
  if (!UUID_RE.test(String(jobId))) throw new GalleryError('Unknown try-on.', 404);
  const text = caption == null ? null : String(caption).trim().slice(0, 280) || null;

  const [[existing]] = /** @type {any} */ (await pool.query(
    `SELECT id, status FROM tryon_gallery_posts WHERE jobId = ?`, [jobId]
  ));
  if (existing && existing.status !== 'withdrawn') throw new GalleryError('You have already shared this try-on.', 409);

  // Ownership, success and expiry are all enforced by readTryOnResult.
  const bytes = await readTryOnResult(jobId, userId);
  const [[job]] = /** @type {any} */ (await pool.query(`SELECT productId FROM ai_tryon_jobs WHERE id = ? AND userId = ?`, [jobId, userId]));
  const [[user]] = /** @type {any} */ (await pool.query(`SELECT firstName, lastName FROM users WHERE id = ?`, [userId]));
  if (!job || !user) throw new GalleryError('Unknown try-on.', 404);

  const imageKey = await storeImage(bytes);
  try {
    if (existing) {
      // Re-sharing after a withdrawal: reuse the row, back to moderation.
      await pool.query(
        `UPDATE tryon_gallery_posts SET imageKey = ?, caption = ?, displayName = ?, status = 'pending',
           consentAt = NOW(), moderatedBy = NULL, moderatedAt = NULL, rejectReason = NULL WHERE id = ?`,
        [imageKey, text, publicName(user), existing.id]
      );
      return getOwnPost(userId, existing.id);
    }
    const [r] = /** @type {any} */ (await pool.query(
      `INSERT INTO tryon_gallery_posts (userId, productId, jobId, imageKey, caption, displayName, status, consentAt)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', NOW())`,
      [userId, job.productId, jobId, imageKey, text, publicName(user)]
    ));
    return getOwnPost(userId, r.insertId);
  } catch (err) {
    await deleteImage(imageKey); // never leave an orphaned copy of someone's photo
    if (/** @type {any} */ (err).code === 'ER_DUP_ENTRY') throw new GalleryError('You have already shared this try-on.', 409);
    throw err;
  }
};

const OWN_COLS = `g.id, g.productId, g.caption, g.displayName, g.status, g.rejectReason, g.created_at, p.title AS productTitle`;

export const getOwnPost = async (/** @type {number} */ userId, /** @type {number} */ id) => {
  const [[row]] = /** @type {any} */ (await pool.query(
    `SELECT ${OWN_COLS}, g.imageKey IS NOT NULL AS hasImage FROM tryon_gallery_posts g LEFT JOIN product p ON p.id = g.productId
     WHERE g.id = ? AND g.userId = ?`, [id, userId]
  ));
  return row || null;
};

export const listOwnPosts = async (/** @type {number} */ userId) => {
  const [rows] = await pool.query(
    `SELECT ${OWN_COLS} FROM tryon_gallery_posts g LEFT JOIN product p ON p.id = g.productId
     WHERE g.userId = ? AND g.status <> 'withdrawn' ORDER BY g.created_at DESC`, [userId]
  );
  return rows;
};

/** Owner withdraws a post: hidden at once, image deleted. */
export const withdrawPost = async (/** @type {number} */ userId, /** @type {number} */ id) => {
  const [[row]] = /** @type {any} */ (await pool.query(
    `SELECT id, imageKey FROM tryon_gallery_posts WHERE id = ? AND userId = ? AND status <> 'withdrawn'`, [id, userId]
  ));
  if (!row) throw new GalleryError('Post not found.', 404);
  await pool.query(`UPDATE tryon_gallery_posts SET status = 'withdrawn', imageKey = NULL WHERE id = ?`, [id]);
  await deleteImage(row.imageKey);
};

// Public visibility: approved, image present, product still on sale from a
// visible vendor (or the platform).
const PUBLIC_WHERE = `g.status = 'approved' AND g.imageKey IS NOT NULL
  AND p.approvalStatus = 'approved' AND (v.status = 'approved' OR p.vendorId IS NULL)`;

/** @param {{ productId?: number|null, limit?: number, offset?: number }} [opts] */
export const listPublicPosts = async ({ productId = null, limit = 24, offset = 0 } = {}) => {
  const lim = Math.max(1, Math.min(Number(limit) || 24, 60));
  const off = Math.max(0, Number(offset) || 0);
  const [rows] = await pool.query(
    `SELECT g.id, g.productId, g.caption, g.displayName, g.moderatedAt AS publishedAt, p.title AS productTitle
     FROM tryon_gallery_posts g
     JOIN product p ON p.id = g.productId
     LEFT JOIN vendors v ON v.userId = p.vendorId
     WHERE ${PUBLIC_WHERE} ${productId ? 'AND g.productId = ?' : ''}
     ORDER BY g.moderatedAt DESC, g.id DESC
     LIMIT ${lim} OFFSET ${off}`,
    productId ? [productId] : []
  );
  return /** @type {any[]} */ (rows).map((r) => ({ ...r, imageUrl: `/api/tryon-gallery/${r.id}/image` }));
};

/** Image bytes for a PUBLIC post only (null otherwise). */
export const readPublicImage = async (/** @type {number} */ id) => {
  const [[row]] = /** @type {any} */ (await pool.query(
    `SELECT g.imageKey FROM tryon_gallery_posts g
     JOIN product p ON p.id = g.productId
     LEFT JOIN vendors v ON v.userId = p.vendorId
     WHERE g.id = ? AND ${PUBLIC_WHERE}`, [id]
  ));
  if (!row) return null;
  try { return await fs.promises.readFile(fileFor(row.imageKey)); }
  catch (err) { if (/** @type {any} */ (err).code === 'ENOENT') return null; throw err; }
};

/** Admin: image for any post that still has one (moderation preview). */
export const readAnyImage = async (/** @type {number} */ id) => {
  const [[row]] = /** @type {any} */ (await pool.query(`SELECT imageKey FROM tryon_gallery_posts WHERE id = ?`, [id]));
  if (!row?.imageKey) return null;
  try { return await fs.promises.readFile(fileFor(row.imageKey)); }
  catch (err) { if (/** @type {any} */ (err).code === 'ENOENT') return null; throw err; }
};

/** @param {string} [status] */
export const adminListPosts = async (status = 'pending') => {
  const allowed = ['pending', 'approved', 'rejected'];
  const st = allowed.includes(status) ? status : 'pending';
  const [rows] = await pool.query(
    `SELECT g.id, g.productId, g.caption, g.displayName, g.status, g.rejectReason, g.created_at, g.moderatedAt,
            p.title AS productTitle
     FROM tryon_gallery_posts g LEFT JOIN product p ON p.id = g.productId
     WHERE g.status = ? ORDER BY g.created_at ${st === 'pending' ? 'ASC' : 'DESC'} LIMIT 200`, [st]
  );
  return /** @type {any[]} */ (rows).map((r) => ({ ...r, imageUrl: `/api/admin/tryon-gallery/${r.id}/image` }));
};

/**
 * Admin approves or rejects. Rejecting deletes the image. Only pending or
 * approved posts can be moderated (a withdrawn post stays withdrawn).
 * @param {{ adminId: number, id: number, action: 'approve'|'reject', reason?: string|null }} p
 */
export const moderatePost = async ({ adminId, id, action, reason }) => {
  if (action !== 'approve' && action !== 'reject') throw new GalleryError('action must be approve or reject', 400);
  const [[row]] = /** @type {any} */ (await pool.query(
    `SELECT id, imageKey, status FROM tryon_gallery_posts WHERE id = ?`, [id]
  ));
  if (!row || row.status === 'withdrawn' || row.status === 'rejected') throw new GalleryError('Post not found or no longer reviewable.', 404);
  if (action === 'approve') {
    if (!row.imageKey) throw new GalleryError('This post has no image.', 409);
    await pool.query(
      `UPDATE tryon_gallery_posts SET status = 'approved', moderatedBy = ?, moderatedAt = NOW(), rejectReason = NULL WHERE id = ?`,
      [adminId, id]
    );
  } else {
    await pool.query(
      `UPDATE tryon_gallery_posts SET status = 'rejected', imageKey = NULL, moderatedBy = ?, moderatedAt = NOW(), rejectReason = ? WHERE id = ?`,
      [adminId, reason ? String(reason).slice(0, 255) : null, id]
    );
    await deleteImage(row.imageKey);
  }
};

/**
 * Delete gallery image files that no post references (e.g. the customer's
 * account was deleted, which cascades the rows but cannot remove files).
 * Files younger than 10 minutes are skipped (a share may be mid-write).
 * @returns {Promise<number>} files removed
 */
export const sweepOrphanGalleryImages = async () => {
  let names;
  try { names = await fs.promises.readdir(galleryDir()); }
  catch (err) { if (/** @type {any} */ (err).code === 'ENOENT') return 0; throw err; }
  const now = Date.now();
  const candidates = [];
  for (const name of names) {
    const full = path.join(galleryDir(), name);
    const stat = await fs.promises.stat(full).catch(() => null);
    if (!stat || now - stat.mtimeMs < 10 * 60 * 1000) continue;
    if (name.endsWith('.tmp')) { await fs.promises.unlink(full).catch(() => {}); continue; }
    const key = name.replace(/\.jpg$/, '');
    if (name.endsWith('.jpg') && UUID_RE.test(key)) candidates.push(key);
  }
  let removed = 0;
  for (let i = 0; i < candidates.length; i += 200) {
    const batch = candidates.slice(i, i + 200);
    const [rows] = /** @type {any} */ (await pool.query(
      `SELECT imageKey FROM tryon_gallery_posts WHERE imageKey IN (${batch.map(() => '?').join(',')})`, batch
    ));
    const live = new Set(rows.map((/** @type {any} */ r) => r.imageKey));
    for (const key of batch) {
      if (!live.has(key)) { await deleteImage(key); removed += 1; }
    }
  }
  return removed;
};
