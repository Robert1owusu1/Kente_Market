// FILE LOCATION: backend/routes/museumRoutes.js
// DESCRIPTION: Kente Museum exhibits (Phase 4, Step 12) — public + admin.
import express from 'express';
import { protect, admin } from '../middleware/authMiddleware.js';
import { cacheMiddleware } from '../middleware/cacheMiddleware.js';
import {
  listPublishedExhibits, getPublishedExhibit,
  adminListExhibits, adminCreateExhibit, adminUpdateExhibit, adminDeleteExhibit,
} from '../controllers/museumController.js';

export const museumRouter = express.Router();
museumRouter.get('/exhibits', cacheMiddleware(60), listPublishedExhibits);
museumRouter.get('/exhibits/:slug', cacheMiddleware(60), getPublishedExhibit);

export const adminMuseumRouter = express.Router();
adminMuseumRouter.use(protect, admin);
adminMuseumRouter.route('/exhibits').get(adminListExhibits).post(adminCreateExhibit);
adminMuseumRouter.route('/exhibits/:id').put(adminUpdateExhibit).delete(adminDeleteExhibit);
