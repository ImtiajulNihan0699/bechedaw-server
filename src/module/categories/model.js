import { collections } from '../../config/db.js';
import { requireString, optionalString, slugify } from '../../utils/validate.js';

export const categoriesCollection = () => collections.categories();

/** Builds a new category document from a request body. */
export function buildCategory(body) {
  const name = requireString(body.name, 'name', { min: 2, max: 60 });
  const now = new Date();

  return {
    name,
    slug: slugify(name),
    description: optionalString(body.description, 'description', { max: 500 }) || '',
    icon: optionalString(body.icon, 'icon', { max: 100 }) || '',
    isActive: body.isActive === undefined ? true : Boolean(body.isActive),
    createdAt: now,
    updatedAt: now,
  };
}

/** Builds a partial update, keeping only the fields the admin actually sent. */
export function buildCategoryUpdate(body) {
  const update = {};

  if (body.name !== undefined) {
    update.name = requireString(body.name, 'name', { min: 2, max: 60 });
    update.slug = slugify(update.name);
  }
  if (body.description !== undefined) {
    update.description = optionalString(body.description, 'description', { max: 500 }) || '';
  }
  if (body.icon !== undefined) {
    update.icon = optionalString(body.icon, 'icon', { max: 100 }) || '';
  }
  if (body.isActive !== undefined) {
    update.isActive = Boolean(body.isActive);
  }

  update.updatedAt = new Date();
  return update;
}
