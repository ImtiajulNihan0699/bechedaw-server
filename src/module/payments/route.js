import { Router } from 'express';
import { requireAuth, requireAdmin, requireBuyer } from '../../middleware/auth.js';
import {
  createCheckoutSession,
  verifyPayment,
  getMyPayments,
  getPaymentByOrder,
  getAllPayments,
} from './controller.js';

const router = Router();

// Buyer checkout flow
router.post('/checkout-session', requireAuth, requireBuyer, createCheckoutSession);
router.post('/verify', requireAuth, verifyPayment);

// Payment records
router.get('/my', requireAuth, getMyPayments);
router.get('/admin/all', requireAuth, requireAdmin, getAllPayments);
router.get('/order/:orderId', requireAuth, getPaymentByOrder);

export default router;
