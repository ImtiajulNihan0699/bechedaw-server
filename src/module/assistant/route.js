import { Router } from 'express';
import { optionalAuth } from '../../middleware/auth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { askAssistant, getAssistantStatus } from './controller.js';

const router = Router();

// Public, but rate limited so the Gemini quota cannot be drained.
// optionalAuth attaches req.user when a token is present, without requiring one.
router.get('/status', getAssistantStatus);
router.post('/chat', rateLimit({ windowMs: 10 * 60 * 1000, max: 20 }), optionalAuth, askAssistant);

export default router;
