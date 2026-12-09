// @ts-check
// FILE LOCATION: backend/controllers/museumController.js
// DESCRIPTION: Kente Museum exhibits (Phase 4, Step 12).
//   Public: list published exhibits; one exhibit by slug with the products
//   woven in its pattern ("shop this pattern").
//   Admin: list all (drafts included), create, update, delete.
import pool from '../config/db.js';
import { clearCache } from '../middleware/cacheMiddleware.js';

/** Public museum responses are cached 60s; drop them on every admin write. */
const bustPublicCache = () => clearCache('/api/museum/');

const FIELDS = ['title', 'patternName', 'meaning', 'history', 'era', 'origin', 'image', 'imageCredit', 'sourceNote', 'sortOrder', 'isPublished'];
const LIMITS = { title: 160, patternName: 160, meaning: 255, era: 120, origin: 160, image: 500, imageCredit: 255, sourceNote: 500, history: 20000 };

/** URL-safe slug from a title. @param {string} s */
export const slugify = (s) => String(s || '')
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  .slice(0, 100);

/** Image must be one of our uploads or an https URL (no javascript:/data: etc). @param {unknown} v */
const validImage = (v) => v == null || v === '' || /^\/(uploads|images)\//.test(String(v)) || /^https:\/\/[^\s]+$/i.test(String(v));

/**
 * Validate + normalise an admin payload. `error` is set when invalid.
 * @param {any} body @param {{ partial?: boolean }} [opts]
 * @returns {{ values: Record<string, any>, error: string | null }}
 */
export const normaliseExhibit = (body, { partial = false } = {}) => {
  /** @type {Record<string, any>} */
  const values = {};
  for (const k of FIELDS) {
    if (body?.[k] === undefined) continue;
    let v = body[k];
    if (k === 'isPublished') v = v ? 1 : 0;
    else if (k === 'sortOrder') v = Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : 0;
    else {
      v = v == null ? null : String(v).trim();
      if (v === '') v = null;
      if (v && v.length > LIMITS[/** @type {keyof typeof LIMITS} */ (k)]) return { values, error: `${k} is too long` };
    }
    values[k] = v;
  }
  if (!partial && !values.title) return { values, error: 'A title is required' };
  if (partial && 'title' in values && !values.title) return { values, error: 'A title is required' };
  if ('image' in values && !validImage(values.image)) return { values, error: 'Image must be an uploaded image or an https:// link' };
  return { values, error: null };
};

const PUBLIC_COLS = `id, slug, title, patternName, meaning, history, era, origin, image, imageCredit, sourceNote, sortOrder, publishedAt, updated_at`;

// @route GET /api/museum/exhibits   @access Public
export const listPublishedExhibits = async (/** @type {any} */ req, /** @type {any} */ res) => {
  const [rows] = await pool.query(
    `SELECT ${PUBLIC_COLS} FROM museum_exhibits WHERE isPublished = 1 ORDER BY sortOrder ASC, id ASC`
  );
  res.json(rows);
};

// @route GET /api/museum/exhibits/:slug   @access Public
export const getPublishedExhibit = async (/** @type {any} */ req, /** @type {any} */ res) => {
  const slug = slugify(req.params.slug);
  const [[exhibit]] = /** @type {any} */ (await pool.query(
    `SELECT ${PUBLIC_COLS} FROM museum_exhibits WHERE slug = ? AND isPublished = 1`, [slug]
  ));
  if (!exhibit) return res.status(404).json({ message: 'Exhibit not found' });

  // "Shop this pattern": approved products from visible vendors (or the
  // platform) woven in this pattern. Same visibility guard as the storefront.
  let products = [];
  if (exhibit.patternName) {
    const [rows] = await pool.query(
      `SELECT p.id, p.title, p.img, p.price, p.patternName, v.businessName AS vendorBusinessName
       FROM product p
       LEFT JOIN vendors v ON v.userId = p.vendorId
       WHERE p.approvalStatus = 'approved'
         AND (v.status = 'approved' OR p.vendorId IS NULL)
         AND LOWER(TRIM(p.patternName)) = LOWER(TRIM(?))
       ORDER BY p.updated_at DESC
       LIMIT 12`,
      [exhibit.patternName]
    );
    products = /** @type {any[]} */ (rows);
  }
  res.json({ ...exhibit, products });
};

// @route GET /api/admin/museum/exhibits   @access Admin
export const adminListExhibits = async (/** @type {any} */ req, /** @type {any} */ res) => {
  const [rows] = await pool.query(
    `SELECT ${PUBLIC_COLS}, isPublished, created_at FROM museum_exhibits ORDER BY sortOrder ASC, id ASC`
  );
  res.json(rows);
};

/** A slug not already taken (appends -2, -3, ...). @param {string} base @param {number|null} [exceptId] */
const uniqueSlug = async (base, exceptId = null) => {
  const root = base || 'exhibit';
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? root : `${root}-${n}`;
    const [[hit]] = /** @type {any} */ (await pool.query(
      `SELECT id FROM museum_exhibits WHERE slug = ? AND (? IS NULL OR id <> ?)`, [candidate, exceptId, exceptId]
    ));
    if (!hit) return candidate;
  }
  throw new Error('Could not allocate a slug');
};

// @route POST /api/admin/museum/exhibits   @access Admin
export const adminCreateExhibit = async (/** @type {any} */ req, /** @type {any} */ res) => {
  const { values, error } = normaliseExhibit(req.body);
  if (error) return res.status(400).json({ message: error });
  const slug = await uniqueSlug(slugify(req.body.slug || values.title));
  const cols = ['slug', ...Object.keys(values), 'createdBy'];
  const vals = [slug, ...Object.values(values), req.user?.id ?? null];
  if (values.isPublished) { cols.push('publishedAt'); vals.push(new Date()); }
  const [r] = /** @type {any} */ (await pool.query(
    `INSERT INTO museum_exhibits (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, vals
  ));
  bustPublicCache();
  const [[row]] = /** @type {any} */ (await pool.query(`SELECT * FROM museum_exhibits WHERE id = ?`, [r.insertId]));
  res.status(201).json(row);
};

// @route PUT /api/admin/museum/exhibits/:id   @access Admin
export const adminUpdateExhibit = async (/** @type {any} */ req, /** @type {any} */ res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Invalid exhibit id' });
  const [[existing]] = /** @type {any} */ (await pool.query(`SELECT id, isPublished FROM museum_exhibits WHERE id = ?`, [id]));
  if (!existing) return res.status(404).json({ message: 'Exhibit not found' });

  const { values, error } = normaliseExhibit(req.body, { partial: true });
  if (error) return res.status(400).json({ message: error });
  if (req.body.slug !== undefined) values.slug = await uniqueSlug(slugify(req.body.slug), id);
  // First publish stamps publishedAt (kept on later edits).
  if (values.isPublished === 1 && !existing.isPublished) values.publishedAt = new Date();
  const keys = Object.keys(values);
  if (!keys.length) return res.status(400).json({ message: 'Nothing to update' });
  await pool.query(
    `UPDATE museum_exhibits SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(values), id]
  );
  bustPublicCache();
  const [[row]] = /** @type {any} */ (await pool.query(`SELECT * FROM museum_exhibits WHERE id = ?`, [id]));
  res.json(row);
};

// @route DELETE /api/admin/museum/exhibits/:id   @access Admin
export const adminDeleteExhibit = async (/** @type {any} */ req, /** @type {any} */ res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Invalid exhibit id' });
  const [r] = /** @type {any} */ (await pool.query(`DELETE FROM museum_exhibits WHERE id = ?`, [id]));
  if (!r.affectedRows) return res.status(404).json({ message: 'Exhibit not found' });
  bustPublicCache();
  res.json({ message: 'Exhibit deleted' });
};
