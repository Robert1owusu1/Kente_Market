// FILE LOCATION: backend/routes/marketingRoutes.js
// DESCRIPTION: Admin email marketing hub (Phase 4, Step 14).
import express from 'express';
import { protect, admin } from '../middleware/authMiddleware.js';
import {
  adminListCampaigns, adminGetCampaign, adminPreviewCampaign, adminCreateCampaign,
  adminUpdateCampaign, adminDeleteCampaign, adminSendTestCampaign, adminSendCampaign,
} from '../controllers/marketingController.js';

const router = express.Router();
router.use(protect, admin);
router.route('/campaigns').get(adminListCampaigns).post(adminCreateCampaign);
router.route('/campaigns/:id').get(adminGetCampaign).put(adminUpdateCampaign).delete(adminDeleteCampaign);
router.get('/campaigns/:id/preview', adminPreviewCampaign);
router.post('/campaigns/:id/test', adminSendTestCampaign);
router.post('/campaigns/:id/send', adminSendCampaign);

export default router;
