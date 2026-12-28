import { env } from '../config/env.js';
import { ApiError } from '../utils/apiError.js';

/** Catches any request that matched no route and answers with JSON. */
export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

/**
 * Central error handler. Known ApiErrors become their own status code,
 * everything else becomes a generic 500 so internal details never leak.
 */
// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
  if (error instanceof ApiError) {
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
    });
  }

  // Duplicate key from a unique index.
  if (error && error.code === 11000) {
    return res.status(409).json({
      success: false,
      message: 'That record already exists',
    });
  }

  // Malformed JSON body.
  if (error && error.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON body' });
  }

  // Unexpected: log the full error server-side, return a safe message.
  console.error(`Unhandled error on ${req.method} ${req.originalUrl}:`, error);

  return res.status(500).json({
    success: false,
    message: 'Something went wrong on the server',
    ...(env.isProduction ? {} : { error: error.message }),
  });
}
