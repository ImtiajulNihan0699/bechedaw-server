import { Router } from 'express';
import { requireAuth, requireAdmin, requireApprovedSeller, requirePurchaser } from '../../middleware/auth.js';
import {
  createOrder,
  getMyOrders,
  getSellerOrders,
  getAllOrders,
  getOrderById,
  updateOrderStatus,
} from './controller.js';

const router = Router();

// Collection routes stay above '/:id'.
router.get('/my', requireAuth, getMyOrders);
router.get('/seller', requireAuth, requireApprovedSeller, getSellerOrders);
router.get('/admin/all', requireAuth, requireAdmin, getAllOrders);

router.post('/', requireAuth, requirePurchaser, createOrder);
router.get('/:id', requireAuth, getOrderById);
router.patch('/:id/status', requireAuth, updateOrderStatus);

export default router;
