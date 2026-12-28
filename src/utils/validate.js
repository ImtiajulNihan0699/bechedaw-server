import { ObjectId } from 'mongodb';
import { badRequest } from './apiError.js';

/** Converts a string to an ObjectId, rejecting anything malformed. */
export function toObjectId(value, fieldName = 'id') {
  if (!ObjectId.isValid(value)) {
    throw badRequest(`Invalid ${fieldName}`);
  }
  return new ObjectId(value);
}

export function isValidObjectId(value) {
  return ObjectId.isValid(value);
}

/**
 * Returns a trimmed string, enforcing presence and length.
 * Anything that is not a string is rejected, which also blocks objects
 * being smuggled in to build MongoDB query operators.
 */
export function requireString(value, fieldName, { min = 1, max = 2000 } = {}) {
  if (typeof value !== 'string') {
    throw badRequest(`${fieldName} must be text`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min) {
    throw badRequest(`${fieldName} is required`);
  }
  if (trimmed.length > max) {
    throw badRequest(`${fieldName} must be at most ${max} characters`);
  }
  return trimmed;
}

/** Same as requireString but allows the field to be absent. */
export function optionalString(value, fieldName, options = {}) {
  if (value === undefined || value === null || value === '') return undefined;
  return requireString(value, fieldName, options);
}

export function requireNumber(value, fieldName, { min = 0, max = Number.MAX_SAFE_INTEGER, integer = false } = {}) {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (typeof value === 'boolean' || value === null || value === '' || Number.isNaN(parsed)) {
    throw badRequest(`${fieldName} must be a number`);
  }
  if (integer && !Number.isInteger(parsed)) {
    throw badRequest(`${fieldName} must be a whole number`);
  }
  if (parsed < min) throw badRequest(`${fieldName} must be at least ${min}`);
  if (parsed > max) throw badRequest(`${fieldName} must be at most ${max}`);
  return parsed;
}

/** Rejects any value outside the allowed list. */
export function requireEnum(value, fieldName, allowed) {
  if (!allowed.includes(value)) {
    throw badRequest(`${fieldName} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

export function optionalEnum(value, fieldName, allowed) {
  if (value === undefined || value === null || value === '') return undefined;
  return requireEnum(value, fieldName, allowed);
}

/** Validates an array of image URLs. */
export function requireImageArray(value, fieldName, { max = 6 } = {}) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw badRequest(`${fieldName} must be a list of image URLs`);
  if (value.length > max) throw badRequest(`${fieldName} may contain at most ${max} images`);
  return value.map((item, index) => {
    const url = requireString(item, `${fieldName}[${index}]`, { max: 500 });
    if (!/^https?:\/\//i.test(url)) {
      throw badRequest(`${fieldName}[${index}] must be a valid http(s) URL`);
    }
    return url;
  });
}

/** Reads page/limit query params and clamps them to sane bounds. */
export function getPagination(query) {
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const requestedLimit = Number.parseInt(query.limit, 10) || 12;
  const limit = Math.min(Math.max(requestedLimit, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
}

/** Builds a URL-friendly slug from a category name. */
export function slugify(text) {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}
