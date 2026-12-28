import { collections } from '../../config/db.js';
import { asyncHandler, notFound, conflict } from '../../utils/apiError.js';
import { sendSuccess } from '../../utils/response.js';
import { toObjectId } from '../../utils/validate.js';
import { categoriesCollection, buildCategory, buildCategoryUpdate } from './model.js';

/** Public: list categories. Admins may also ask for inactive ones. */
export const getAllCategories = asyncHandler(async (req, res) => {
  const isAdmin = req.user && req.user.role === 'admin';
  const includeInactive = isAdmin && req.query.includeInactive === 'true';

  const filter = includeInactive ? {} : { isActive: true };
  const categories = await categoriesCollection().find(filter).sort({ name: 1 }).toArray();

  sendSuccess(res, 200, categories);
});

/** Public: a single category by id. */
export const getCategoryById = asyncHandler(async (req, res) => {
  const category = await categoriesCollection().findOne({ _id: toObjectId(req.params.id, 'category id') });
  if (!category) throw notFound('Category not found');

  sendSuccess(res, 200, category);
});

/** Admin: create a category. */
export const createCategory = asyncHandler(async (req, res) => {
  const category = buildCategory(req.body);

  const existing = await categoriesCollection().findOne({ slug: category.slug });
  if (existing) throw conflict('A category with this name already exists');

  const result = await categoriesCollection().insertOne(category);
  sendSuccess(res, 201, { _id: result.insertedId, ...category });
});

/** Admin: update a category. */
export const updateCategory = asyncHandler(async (req, res) => {
  const categoryId = toObjectId(req.params.id, 'category id');
  const update = buildCategoryUpdate(req.body);

  if (update.slug) {
    const duplicate = await categoriesCollection().findOne({ slug: update.slug, _id: { $ne: categoryId } });
    if (duplicate) throw conflict('Another category already uses this name');
  }

  const updated = await categoriesCollection().findOneAndUpdate(
    { _id: categoryId },
    { $set: update },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('Category not found');

  sendSuccess(res, 200, updated);
});

/**
 * Admin: delete a category.
 * Refuses while listings still reference it, so listings are never orphaned.
 * Deactivating is offered as the safe alternative.
 */
export const deleteCategory = asyncHandler(async (req, res) => {
  const categoryId = toObjectId(req.params.id, 'category id');

  const category = await categoriesCollection().findOne({ _id: categoryId });
  if (!category) throw notFound('Category not found');

  const listingsUsingCategory = await collections.listings().countDocuments({ categoryId });
  if (listingsUsingCategory > 0) {
    throw conflict(
      `This category is used by ${listingsUsingCategory} listing(s). Move or remove them first, or set isActive to false instead.`,
    );
  }

  await categoriesCollection().deleteOne({ _id: categoryId });
  sendSuccess(res, 200, { _id: categoryId, deleted: true });
});
