// @ts-check
// FILE LOCATION: backend/controllers/tryOnGalleryController.js
// DESCRIPTION: HTTP layer for the try-on gallery (Phase 4, Step 13). The
//   privacy rules live in Services/tryOn/galleryService.js.
import {
  sharePost, listOwnPosts, withdrawPost, listPublicPosts, readPublicImage,
  readAnyImage, adminListPosts, moderatePost, GalleryError,
} from '../Services/tryOn/galleryService.js';
import { TryOnServiceError } from '../Services/tryOn/errors.js';
import { TryOnInputError } from '../utils/tryOnImage.js';

/** Map known errors to their status; anything else goes to errorMiddleware. */
const handled = (/** @type {(req: any, res: any) => Promise<any>} */ fn) => async (/** @type {any} */ req, /** @type {any} */ res) => {
  try { await fn(req, res); }
  catch (err) {
    if (err instanceof GalleryError) return res.status(err.status).json({ message: err.message });
    if (err instanceof TryOnInputError) return res.status(err.statusCode).json({ message: err.message });
    if (err instanceof TryOnServiceError) {
      // e.g. result_expired / not_found — tell the customer plainly.
      return res.status(err.httpStatus >= 500 ? 409 : err.httpStatus).json({ message: err.message, code: err.code });
    }
    throw err;
  }
};

const sendJpeg = (/** @type {any} */ res, /** @type {Buffer} */ bytes, /** @type {string} */ cache) => {
  res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
  res.status(200).send(bytes);
};

const intId = (/** @type {unknown} */ v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

// POST /api/tryon-gallery   (customer) { jobId, caption?, consent: true }
export const shareToGallery = handled(async (req, res) => {
  const post = await sharePost({ userId: req.user.id, jobId: String(req.body?.jobId || ''), caption: req.body?.caption, consent: req.body?.consent === true });
  res.status(201).json(post);
});

// GET /api/tryon-gallery/mine   (customer)
export const getMyGalleryPosts = handled(async (req, res) => { res.json(await listOwnPosts(req.user.id)); });

// DELETE /api/tryon-gallery/:id   (customer, own post)
export const withdrawGalleryPost = handled(async (req, res) => {
  const id = intId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid post id' });
  await withdrawPost(req.user.id, id);
  res.json({ message: 'Removed from the gallery' });
});

// GET /api/tryon-gallery?productId=&limit=&offset=   (public)
export const getPublicGallery = handled(async (req, res) => {
  res.json(await listPublicPosts({ productId: intId(req.query.productId), limit: Number(req.query.limit), offset: Number(req.query.offset) }));
});

// GET /api/tryon-gallery/:id/image   (public; approved posts only)
export const getPublicGalleryImage = handled(async (req, res) => {
  const id = intId(req.params.id);
  const bytes = id ? await readPublicImage(id) : null;
  if (!bytes) return res.status(404).json({ message: 'Not found' });
  // Short public cache so a withdrawal/rejection takes effect quickly.
  sendJpeg(res, bytes, 'public, max-age=300');
});

// GET /api/admin/tryon-gallery?status=pending|approved|rejected
export const adminGetGallery = handled(async (req, res) => { res.json(await adminListPosts(String(req.query.status || 'pending'))); });

// GET /api/admin/tryon-gallery/:id/image
export const adminGetGalleryImage = handled(async (req, res) => {
  const id = intId(req.params.id);
  const bytes = id ? await readAnyImage(id) : null;
  if (!bytes) return res.status(404).json({ message: 'Not found' });
  sendJpeg(res, bytes, 'private, no-store');
});

// PUT /api/admin/tryon-gallery/:id   { action: 'approve'|'reject', reason? }
export const adminModerateGallery = handled(async (req, res) => {
  const id = intId(req.params.id);
  if (!id) return res.status(400).json({ message: 'Invalid post id' });
  await moderatePost({ adminId: req.user.id, id, action: req.body?.action, reason: req.body?.reason });
  res.json({ message: req.body?.action === 'approve' ? 'Approved' : 'Rejected and image deleted' });
});
