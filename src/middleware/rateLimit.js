import { ApiError } from '../utils/apiError.js';

/**
 * A small in-memory rate limiter, used to stop the assistant endpoint from
 * burning through the Gemini quota. Kept dependency-free on purpose.
 *
 * The counters live in this process, so the limit resets on restart and
 * applies per instance. That is fine for a single-server deployment.
 */
export function rateLimit({ windowMs = 10 * 60 * 1000, max = 20 } = {}) {
  const hits = new Map();

  /** Drops expired entries so the map cannot grow without bound. */
  function prune(now) {
    for (const [key, entry] of hits) {
      if (now > entry.resetAt) hits.delete(key);
    }
  }

  return (req, res, next) => {
    const now = Date.now();
    if (hits.size > 500) prune(now);

    const key = req.ip || 'unknown';
    const entry = hits.get(key);

    if (!entry || now > entry.resetAt) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    entry.count += 1;
    if (entry.count > max) {
      const secondsLeft = Math.ceil((entry.resetAt - now) / 1000);
      return next(new ApiError(429, `Too many requests. Try again in ${secondsLeft} seconds.`));
    }
    next();
  };
}
