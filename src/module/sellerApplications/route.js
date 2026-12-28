import { Router } from 'express';
import { requireAuth, requireAdmin } from '../../middleware/auth.js';
import {
  submitApplication,
  getMyApplications,
  getMyApplicationStatus,
  getAllApplications,
  getApplicationById,
  approveApplication,
  rejectApplication,
} from './controller.js';

const router = Router();

// Signed-in users. These stay above '/:id'.
router.post('/', requireAuth, submitApplication);
router.get('/me', requireAuth, getMyApplications);
router.get('/me/status', requireAuth, getMyApplicationStatus);

// Admin review
router.get('/', requireAuth, requireAdmin, getAllApplications);
router.get('/:id', requireAuth, requireAdmin, getApplicationById);
router.patch('/:id/approve', requireAuth, requireAdmin, approveApplication);
router.patch('/:id/reject', requireAuth, requireAdmin, rejectApplication);

export default router;
