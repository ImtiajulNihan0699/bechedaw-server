import { Router } from 'express';
import { requireAuth, requireAdmin } from '../../middleware/auth.js';
import {
  getMyProfile,
  updateMyProfile,
  getAllUsers,
  getUserById,
  updateUserRole,
  updateUserStatus,
} from './controller.js';

const router = Router();

// The signed-in user's own profile.
// These stay above '/:id' so that "me" is never read as an id.
router.get('/me', requireAuth, getMyProfile);
router.patch('/me', requireAuth, updateMyProfile);

// Admin user management
router.get('/', requireAuth, requireAdmin, getAllUsers);
router.get('/:id', requireAuth, requireAdmin, getUserById);
router.patch('/:id/role', requireAuth, requireAdmin, updateUserRole);
router.patch('/:id/status', requireAuth, requireAdmin, updateUserStatus);

export default router;
