// FILE LOCATION: backend/routes/tryOnGalleryRoutes.js
// DESCRIPTION: Try-on gallery (Phase 4, Step 13) — customer, public, admin.
import express from 'express';
import { protect, admin } from '../middleware/authMiddleware.js';
import {
  shareToGallery, getMyGalleryPosts, withdrawGalleryPost, getPublicGallery, getPublicGalleryImage,
  adminGetGallery, adminGetGalleryImage, adminModerateGallery,
} from '../controllers/tryOnGalleryController.js';

export const tryOnGalleryRouter = express.Router();
tryOnGalleryRouter.get('/', getPublicGallery);
tryOnGalleryRouter.get('/mine', protect, getMyGalleryPosts);
tryOnGalleryRouter.post('/', protect, shareToGallery);
tryOnGalleryRouter.get('/:id/image', getPublicGalleryImage);
tryOnGalleryRouter.delete('/:id', protect, withdrawGalleryPost);

export const adminTryOnGalleryRouter = express.Router();
adminTryOnGalleryRouter.use(protect, admin);
adminTryOnGalleryRouter.get('/', adminGetGallery);
adminTryOnGalleryRouter.get('/:id/image', adminGetGalleryImage);
adminTryOnGalleryRouter.put('/:id', adminModerateGallery);
