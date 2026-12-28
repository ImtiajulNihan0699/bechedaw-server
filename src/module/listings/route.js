import { Router } from 'express';
import {
  requireAuth,
  requireAdmin,
  requireApprovedSeller,
  optionalAuth,
} from '../../middleware/auth.js';
import {
  getPublicListings,
  getListingById,
  createListing,
  getMyListings,
  updateListing,
  updateListingStatus,
  deleteListing,
  getAllListingsForAdmin,
  moderateListing,
} from './controller.js';

const router = Router();

// Seller and admin collections. These stay above '/:id'.
router.get('/my/listings', requireAuth, requireApprovedSeller, getMyListings);
router.get('/admin/all', requireAuth, requireAdmin, getAllListingsForAdmin);

// Public browsing
router.get('/', getPublicListings);
router.get('/:id', optionalAuth, getListingById);

// Approved sellers
router.post('/', requireAuth, requireApprovedSeller, createListing);
router.patch('/:id', requireAuth, requireApprovedSeller, updateListing);
router.patch('/:id/status', requireAuth, requireApprovedSeller, updateListingStatus);
router.delete('/:id', requireAuth, requireApprovedSeller, deleteListing);

// Admin moderation
router.patch('/:id/moderate', requireAuth, requireAdmin, moderateListing);

export default router;
