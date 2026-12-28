import { Router } from 'express';
import { requireAuth, requireAdmin } from '../../middleware/auth.js';
import {
  createReview,
  getListingReviews,
  getListingRatingSummary,
  getSellerReviews,
  getSellerRatingSummary,
  getMyReviews,
  deleteReview,
  getAllReviews,
  moderateReview,
} from './controller.js';

const router = Router();

// Signed-in user routes stay above '/:id'.
router.post('/', requireAuth, createReview);
router.get('/my', requireAuth, getMyReviews);
router.get('/admin/all', requireAuth, requireAdmin, getAllReviews);

// Public
router.get('/listing/:listingId', getListingReviews);
router.get('/listing/:listingId/summary', getListingRatingSummary);
router.get('/seller/:sellerId', getSellerReviews);
router.get('/seller/:sellerId/summary', getSellerRatingSummary);

// Reviewer or admin
router.delete('/:id', requireAuth, deleteReview);

// Admin moderation
router.patch('/:id/moderate', requireAuth, requireAdmin, moderateReview);

export default router;
