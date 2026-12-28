import { Router } from 'express';
import usersRoutes from '../module/users/route.js';
import categoriesRoutes from '../module/categories/route.js';
import listingsRoutes from '../module/listings/route.js';
import ordersRoutes from '../module/orders/route.js';
import paymentsRoutes from '../module/payments/route.js';
import reviewsRoutes from '../module/reviews/route.js';
import sellerApplicationsRoutes from '../module/sellerApplications/route.js';
import assistantRoutes from '../module/assistant/route.js';

const router = Router();

router.use('/users', usersRoutes);
router.use('/categories', categoriesRoutes);
router.use('/listings', listingsRoutes);
router.use('/orders', ordersRoutes);
router.use('/payments', paymentsRoutes);
router.use('/reviews', reviewsRoutes);
router.use('/seller-applications', sellerApplicationsRoutes);
router.use('/assistant', assistantRoutes);

export default router;
