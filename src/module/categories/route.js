import { Router } from 'express';
import { requireAuth, requireAdmin, optionalAuth } from '../../middleware/auth.js';
import {
  getAllCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
} from './controller.js';

const router = Router();

// Public
router.get('/', optionalAuth, getAllCategories);
router.get('/:id', getCategoryById);

// Admin only
router.post('/', requireAuth, requireAdmin, createCategory);
router.patch('/:id', requireAuth, requireAdmin, updateCategory);
router.delete('/:id', requireAuth, requireAdmin, deleteCategory);

export default router;
