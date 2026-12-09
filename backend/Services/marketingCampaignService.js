// @ts-check
// FILE LOCATION: backend/Services/marketingCampaignService.js
// DESCRIPTION: Email marketing hub (Phase 4, Step 14).
//   - Campaign content is PLAIN TEXT written by an admin; it is escaped into a
//     fixed branded template (no admin-supplied HTML reaches inboxes).
//   - Every email has an unsubscribe link + a List-Unsubscribe header.
//   - Sending snapshots current subscribers into marketing_campaign_deliveries
//     (unique per campaign+email) and works through 'pending' rows at a steady
//     rate. A restart resumes from the pending rows (resumeSendingCampaigns);
//     an address is never emailed twice for one campaign.
//   - Someone who unsubscribes mid-send is skipped.
import pool from '../config/db.js';
import { escapeHtml } from '../utils/htmlEscape.js';
import { sendEmailSafely, emailEnabled } from '../utils/emailService.js';
import { frontendBaseUrl } from '../config/frontendOrigins.js';

const NOT_CONFIGURED = 'Email sending is not set up on the server (EMAIL_USER / EMAIL_PASSWORD), so nothing was sent.';

export class CampaignError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status) { super(message); this.status = status; }
}

const LIMITS = { subject: 150, headline: 150, body: 20000, image: 500, ctaLabel: 60, ctaUrl: 500 };
const FIELDS = /** @type {(keyof typeof LIMITS)[]} */ (Object.keys(LIMITS));

/** Links must be https:// or a site path (no javascript:, data:, http:). @param {string} v */
const safeUrl = (v) => /^https:\/\/[^\s"'<>]+$/i.test(v) || /^\/[^\s"'<>]*$/.test(v);

/** @param {any} body @param {{ partial?: boolean }} [opts] */
export const normaliseCampaign = (body, { partial = false } = {}) => {
  /** @type {Record<string, string|null>} */
  const values = {};
  for (const k of FIELDS) {
    if (body?.[k] === undefined) continue;
    const v = body[k] == null ? null : String(body[k]).trim() || null;
    if (v && v.length > LIMITS[k]) return { error: `${k} is too long (max ${LIMITS[k]} characters)` };
    values[k] = v;
  }
  for (const req of /** @type {const} */ (['subject', 'body'])) {
    if ((!partial || req in values) && !values[req]) return { error: `${req === 'subject' ? 'A subject' : 'Some text'} is required` };
  }
  for (const k of /** @type {const} */ (['ctaUrl', 'image'])) {
    if (values[k] && !safeUrl(/** @type {string} */ (values[k]))) return { error: `${k === 'ctaUrl' ? 'Button link' : 'Image'} must start with https:// or /` };
  }
  if (values.ctaUrl && !('ctaLabel' in values ? values.ctaLabel : true)) return { error: 'Add button text for the link' };
  return { values };
};

/** Absolute URL for a site path, using the configured frontend origin. @param {string|null} v */
const absolute = (v) => (!v ? null : v.startsWith('/') ? `${frontendBaseUrl()}${v}` : v);

export const unsubscribeUrl = (/** @type {string} */ email) =>
  `${frontendBaseUrl()}/unsubscribe?email=${encodeURIComponent(email)}`;

/**
 * Render the campaign email. Everything admin-written is escaped.
 * @param {{ subject: string, headline?: string|null, body: string, image?: string|null, ctaLabel?: string|null, ctaUrl?: string|null }} c
 * @param {string} email recipient (for the unsubscribe link)
 */
export const renderCampaignEmail = (c, email) => {
  const paras = String(c.body).split(/\n{2,}/).map((p) =>
    `<p style="margin:0 0 16px;line-height:1.6;color:#333">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`
  ).join('');
  const img = absolute(c.image || null);
  const cta = c.ctaLabel && c.ctaUrl ? absolute(c.ctaUrl) : null;
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ee;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#fff;border-radius:12px;overflow:hidden">
<tr><td style="background:#7a4a10;color:#fff;padding:18px 24px;font-size:20px;font-weight:bold">Bonwire Kente</td></tr>
${img ? `<tr><td><img src="${escapeHtml(img)}" alt="" width="600" style="display:block;width:100%;height:auto"></td></tr>` : ''}
<tr><td style="padding:24px">
${c.headline ? `<h1 style="margin:0 0 16px;font-size:24px;color:#1f2937">${escapeHtml(c.headline)}</h1>` : ''}
${paras}
${cta ? `<p style="margin:24px 0"><a href="${escapeHtml(cta)}" style="background:#b45309;color:#fff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">${escapeHtml(/** @type {string} */ (c.ctaLabel))}</a></p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;border-top:1px solid #eee;font-size:12px;color:#888;line-height:1.5">
You are receiving this because you subscribed to Bonwire Kente updates.
<a href="${escapeHtml(unsubscribeUrl(email))}" style="color:#888">Unsubscribe</a>
</td></tr></table></td></tr></table></body></html>`;
};

/** @type {null | ((to: string, subject: string, html: string, opts: any) => Promise<boolean>)} */
let testSender = null;
/** Tests only: capture emails instead of using SMTP. Pass null to restore. */
export const __setCampaignSenderForTests = (/** @type {typeof testSender} */ fn) => { testSender = fn; };
const canSend = () => Boolean(testSender) || emailEnabled();

const sendOne = async (/** @type {any} */ c, /** @type {string} */ email) =>
  (testSender || sendEmailSafely)(email, c.subject, renderCampaignEmail(c, email), {
    headers: { 'List-Unsubscribe': `<${unsubscribeUrl(email)}>` },
  });

// --- CRUD -----------------------------------------------------------------

export const listCampaigns = async () => {
  const [rows] = await pool.query(`SELECT * FROM marketing_campaigns ORDER BY created_at DESC LIMIT 200`);
  return rows;
};

export const getCampaign = async (/** @type {number} */ id) => {
  const [[row]] = /** @type {any} */ (await pool.query(`SELECT * FROM marketing_campaigns WHERE id = ?`, [id]));
  return row || null;
};

/** @param {any} body @param {number|null} adminId */
export const createCampaign = async (body, adminId) => {
  const { values, error } = normaliseCampaign(body);
  if (error) throw new CampaignError(error, 400);
  const keys = Object.keys(/** @type {object} */ (values));
  const [r] = /** @type {any} */ (await pool.query(
    `INSERT INTO marketing_campaigns (${[...keys, 'createdBy'].join(', ')}) VALUES (${[...keys, 'createdBy'].map(() => '?').join(', ')})`,
    [...Object.values(/** @type {object} */ (values)), adminId]
  ));
  return getCampaign(r.insertId);
};

/** Drafts only: a campaign that has started sending is frozen. */
export const updateCampaign = async (/** @type {number} */ id, /** @type {any} */ body) => {
  const c = await getCampaign(id);
  if (!c) throw new CampaignError('Campaign not found', 404);
  if (c.status !== 'draft') throw new CampaignError('A campaign cannot be edited once sending has started', 409);
  const { values, error } = normaliseCampaign(body, { partial: true });
  if (error) throw new CampaignError(error, 400);
  const keys = Object.keys(/** @type {object} */ (values));
  if (!keys.length) throw new CampaignError('Nothing to update', 400);
  await pool.query(`UPDATE marketing_campaigns SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(/** @type {object} */ (values)), id]);
  return getCampaign(id);
};

export const deleteCampaign = async (/** @type {number} */ id) => {
  const c = await getCampaign(id);
  if (!c) throw new CampaignError('Campaign not found', 404);
  if (c.status !== 'draft') throw new CampaignError('Only drafts can be deleted', 409);
  await pool.query(`DELETE FROM marketing_campaigns WHERE id = ?`, [id]);
};

export const activeSubscriberCount = async () => {
  const [[r]] = /** @type {any} */ (await pool.query(`SELECT COUNT(*) AS n FROM subscribers WHERE subscribed = 1`));
  return Number(r.n);
};

/**
 * Queue one copy to an admin-chosen address to check it looks right.
 * Everything that can be checked is checked first (and throws); the send
 * itself is detached so a slow SMTP server never holds the request open
 * (see tests/emailResponseBudget.test.js). Delivery failures are logged.
 */
export const startTestSend = async (/** @type {number} */ id, /** @type {string} */ to) => {
  const c = await getCampaign(id);
  if (!c) throw new CampaignError('Campaign not found', 404);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to || ''))) throw new CampaignError('A valid email is required', 400);
  if (!canSend()) throw new CampaignError(NOT_CONFIGURED, 409);
  // Wrapped in an object on purpose: awaiting startTestSend resolves once
  // validation passes, NOT when the email is delivered.
  const delivery = sendOne({ ...c, subject: `[TEST] ${c.subject}` }, to)
    .then((ok) => { if (!ok) console.error(` campaign ${id}: test email to ${to.replace(/^(.).*@/, '$1***@')} failed`); return ok; })
    .catch((err) => { console.error(` campaign ${id}: test email error: ${err.message}`); return false; });
  return { delivery };
};

// --- Sending ----------------------------------------------------------------

const running = new Set();
/** Gap between emails (ms) — keeps SMTP providers happy. Override for tests. */
const gapMs = () => Math.max(0, Number(process.env.CAMPAIGN_SEND_GAP_MS ?? 400));
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Work through a campaign's pending deliveries. Safe to call repeatedly: one
 * runner per campaign per process, and each delivery is claimed with a
 * conditional UPDATE so two processes never send the same row.
 * @param {number} id
 */
export const processCampaign = async (id) => {
  if (running.has(id)) return;
  running.add(id);
  try {
    const c = await getCampaign(id);
    if (!c || c.status !== 'sending') return;
    for (;;) {
      const [rows] = /** @type {any} */ (await pool.query(
        `SELECT id, email FROM marketing_campaign_deliveries WHERE campaignId = ? AND status = 'pending' ORDER BY id LIMIT 50`, [id]
      ));
      if (!rows.length) break;
      for (const d of rows) {
        // Claim it (pending → failed placeholder with attemptedAt), so a crash
        // mid-send never resends: an unconfirmed attempt is not retried.
        const [claim] = /** @type {any} */ (await pool.query(
          `UPDATE marketing_campaign_deliveries SET status = 'failed', attemptedAt = NOW() WHERE id = ? AND status = 'pending'`, [d.id]
        ));
        if (claim.affectedRows !== 1) continue;
        const [[sub]] = /** @type {any} */ (await pool.query(`SELECT subscribed FROM subscribers WHERE email = ?`, [d.email]));
        if (!sub || !sub.subscribed) {
          await pool.query(`UPDATE marketing_campaign_deliveries SET status = 'skipped' WHERE id = ?`, [d.id]);
          continue;
        }
        const ok = await sendOne(c, d.email);
        if (ok) await pool.query(`UPDATE marketing_campaign_deliveries SET status = 'sent' WHERE id = ?`, [d.id]);
        if (gapMs()) await sleep(gapMs());
      }
      await refreshCounts(id);
    }
    await refreshCounts(id);
    await pool.query(`UPDATE marketing_campaigns SET status = 'sent', sentAt = NOW() WHERE id = ? AND status = 'sending'`, [id]);
  } finally {
    running.delete(id);
  }
};

const refreshCounts = async (/** @type {number} */ id) => {
  await pool.query(
    `UPDATE marketing_campaigns c SET
       sentCount = (SELECT COUNT(*) FROM marketing_campaign_deliveries d WHERE d.campaignId = c.id AND d.status = 'sent'),
       failedCount = (SELECT COUNT(*) FROM marketing_campaign_deliveries d WHERE d.campaignId = c.id AND d.status = 'failed')
     WHERE c.id = ?`, [id]
  );
};

/**
 * Start sending a draft to every current subscriber. Returns at once; the
 * emails go out in the background.
 * @param {number} id
 * @returns {Promise<{ recipientCount: number }>}
 */
export const startSend = async (id) => {
  // Refuse up front: sending with email off would mark every recipient failed.
  if (!canSend()) throw new CampaignError(NOT_CONFIGURED, 409);
  const conn = await pool.getConnection();
  let recipientCount = 0;
  try {
    await conn.beginTransaction();
    const [[c]] = /** @type {any} */ (await conn.query(`SELECT id, status FROM marketing_campaigns WHERE id = ? FOR UPDATE`, [id]));
    if (!c) throw new CampaignError('Campaign not found', 404);
    if (c.status !== 'draft') throw new CampaignError('This campaign has already been sent', 409);
    const [ins] = /** @type {any} */ (await conn.query(
      `INSERT IGNORE INTO marketing_campaign_deliveries (campaignId, email)
       SELECT ?, email FROM subscribers WHERE subscribed = 1`, [id]
    ));
    recipientCount = ins.affectedRows;
    if (!recipientCount) throw new CampaignError('There are no subscribers to send to yet', 409);
    await conn.query(
      `UPDATE marketing_campaigns SET status = 'sending', recipientCount = ?, sendStartedAt = NOW() WHERE id = ?`, [recipientCount, id]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
  processCampaign(id).catch((err) => console.error(` campaign ${id} send error: ${err.message}`));
  return { recipientCount };
};

/** Scheduler / boot: pick up campaigns interrupted mid-send. */
export const resumeSendingCampaigns = async () => {
  const [rows] = /** @type {any} */ (await pool.query(`SELECT id FROM marketing_campaigns WHERE status = 'sending'`));
  for (const r of rows) await processCampaign(r.id);
  return rows.length;
};
