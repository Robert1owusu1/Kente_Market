// @ts-check
// FILE LOCATION: backend/controllers/marketingController.js
// DESCRIPTION: Admin email marketing hub (Phase 4, Step 14).
import {
  listCampaigns, getCampaign, createCampaign, updateCampaign, deleteCampaign,
  startTestSend, startSend, activeSubscriberCount, renderCampaignEmail, CampaignError,
} from '../Services/marketingCampaignService.js';

const handled = (/** @type {(req: any, res: any) => Promise<any>} */ fn) => async (/** @type {any} */ req, /** @type {any} */ res) => {
  try { await fn(req, res); }
  catch (err) {
    if (err instanceof CampaignError) return res.status(err.status).json({ message: err.message });
    throw err;
  }
};
const intId = (/** @type {unknown} */ v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const needId = (/** @type {any} */ req) => {
  const id = intId(req.params.id);
  if (!id) throw new CampaignError('Invalid campaign id', 400);
  return id;
};

// GET /api/admin/marketing/campaigns
export const adminListCampaigns = handled(async (req, res) => {
  res.json({ campaigns: await listCampaigns(), subscriberCount: await activeSubscriberCount() });
});

// GET /api/admin/marketing/campaigns/:id
export const adminGetCampaign = handled(async (req, res) => {
  const c = await getCampaign(needId(req));
  if (!c) return res.status(404).json({ message: 'Campaign not found' });
  res.json(c);
});

// GET /api/admin/marketing/campaigns/:id/preview  → the email HTML
export const adminPreviewCampaign = handled(async (req, res) => {
  const c = await getCampaign(needId(req));
  if (!c) return res.status(404).json({ message: 'Campaign not found' });
  res.set('Content-Type', 'text/html; charset=utf-8');
  // Preview only: scripts can never run inside it.
  res.set('Content-Security-Policy', "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'");
  res.send(renderCampaignEmail(c, 'preview@example.com'));
});

// POST /api/admin/marketing/campaigns
export const adminCreateCampaign = handled(async (req, res) => {
  res.status(201).json(await createCampaign(req.body, req.user?.id ?? null));
});

// PUT /api/admin/marketing/campaigns/:id
export const adminUpdateCampaign = handled(async (req, res) => { res.json(await updateCampaign(needId(req), req.body)); });

// DELETE /api/admin/marketing/campaigns/:id
export const adminDeleteCampaign = handled(async (req, res) => {
  await deleteCampaign(needId(req));
  res.json({ message: 'Campaign deleted' });
});

// POST /api/admin/marketing/campaigns/:id/test   { to }
export const adminSendTestCampaign = handled(async (req, res) => {
  // Resolves after validation; the email itself goes out after we answer.
  await startTestSend(needId(req), String(req.body?.to || req.user?.email || ''));
  res.status(202).json({ message: 'Test email on its way' });
});

// POST /api/admin/marketing/campaigns/:id/send
export const adminSendCampaign = handled(async (req, res) => {
  const { recipientCount } = await startSend(needId(req));
  res.status(202).json({ message: `Sending to ${recipientCount} subscribers`, recipientCount });
});
