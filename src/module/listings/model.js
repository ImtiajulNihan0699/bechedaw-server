import { collections } from '../../config/db.js';
import { env } from '../../config/env.js';
import { badRequest } from '../../utils/apiError.js';
import {
  requireString,
  optionalString,
  requireNumber,
  requireEnum,
  optionalEnum,
  requireImageArray,
  toObjectId,
} from '../../utils/validate.js';

export const listingsCollection = () => collections.listings();

/** Whether the seller is currently offering the item. */
export const LISTING_STATUSES = ['active', 'inactive', 'sold'];
/** Whether an admin has cleared the listing for public display. */
export const MODERATION_STATUSES = ['pending', 'approved', 'rejected'];
export const LISTING_CONDITIONS = ['new', 'like_new', 'used', 'refurbished'];

/**
 * Seller statuses that still appear in public browsing.
 *
 * 'sold' is included so a listing that ran out of stock stays visible and can
 * be labelled sold out. Only 'inactive', which the seller chooses deliberately,
 * hides a listing from the public.
 */
export const PUBLIC_LISTING_STATUSES = ['active', 'sold'];

/**
 * Only listings matching this are visible to the public.
 *
 * Stock is deliberately NOT part of this filter. Running out of stock makes a
 * listing unavailable, never invisible, and never changes its moderation state.
 */
export const PUBLIC_LISTING_FILTER = {
  status: { $in: PUBLIC_LISTING_STATUSES },
  moderationStatus: 'approved',
};

/**
 * The only listing fields any public caller receives.
 *
 * Declared as an allowlist rather than an exclusion, so a field added to the
 * listing document later is private by default and has to be opted in here.
 * 'moderationNote' is deliberately absent: it holds admin-authored review
 * commentary meant for the seller, not for the public.
 */
export const PUBLIC_LISTING_PROJECTION = {
  title: 1,
  description: 1,
  price: 1,
  currency: 1,
  quantity: 1,
  categoryId: 1,
  sellerId: 1,
  condition: 1,
  location: 1,
  images: 1,
  status: 1,
  moderationStatus: 1,
  createdAt: 1,
  updatedAt: 1,
};

/** Removes fields a public caller must not see from a single listing. */
export function toPublicListing(listing) {
  const publicListing = {};
  for (const field of ['_id', ...Object.keys(PUBLIC_LISTING_PROJECTION)]) {
    if (listing[field] !== undefined) publicListing[field] = listing[field];
  }
  return publicListing;
}

/** Whether a listing should be shown to anyone browsing publicly. */
export function isPubliclyVisible(listing) {
  return listing.moderationStatus === 'approved' && PUBLIC_LISTING_STATUSES.includes(listing.status);
}

/** Adds the derived stock fields the frontend needs to label a listing card. */
export function withAvailability(listing) {
  const inStock = (listing.quantity || 0) > 0;
  return {
    ...listing,
    inStock,
    availability: inStock ? 'in_stock' : 'sold_out',
  };
}

/** Prices are stored in major units (e.g. taka) with at most 2 decimal places. */
function validatePrice(value) {
  const price = requireNumber(value, 'price', { min: 1, max: 100000000 });
  if (Math.round(price * 100) !== price * 100) {
    throw badRequest('price may have at most 2 decimal places');
  }
  return price;
}

/** Builds a new listing document. */
export function buildListing(body, sellerId) {
  const now = new Date();

  return {
    title: requireString(body.title, 'title', { min: 3, max: 120 }),
    description: requireString(body.description, 'description', { min: 10, max: 5000 }),
    price: validatePrice(body.price),
    currency: env.currency,
    quantity: requireNumber(body.quantity === undefined ? 1 : body.quantity, 'quantity', {
      min: 1,
      max: 10000,
      integer: true,
    }),
    categoryId: toObjectId(body.categoryId, 'categoryId'),
    sellerId,
    condition: requireEnum(body.condition || 'used', 'condition', LISTING_CONDITIONS),
    location: requireString(body.location, 'location', { min: 2, max: 120 }),
    images: requireImageArray(body.images, 'images'),
    status: 'active',
    // Every new listing waits for admin moderation before it appears publicly.
    moderationStatus: 'pending',
    moderationNote: '',
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Builds a partial update for a seller editing their own listing.
 * Returns the update plus a flag telling the caller whether the public-facing
 * content changed, which means the listing must be moderated again.
 */
export function buildListingUpdate(body) {
  const update = {};
  let contentChanged = false;

  if (body.title !== undefined) {
    update.title = requireString(body.title, 'title', { min: 3, max: 120 });
    contentChanged = true;
  }
  if (body.description !== undefined) {
    update.description = requireString(body.description, 'description', { min: 10, max: 5000 });
    contentChanged = true;
  }
  if (body.images !== undefined) {
    update.images = requireImageArray(body.images, 'images');
    contentChanged = true;
  }
  if (body.price !== undefined) {
    update.price = validatePrice(body.price);
  }
  if (body.quantity !== undefined) {
    update.quantity = requireNumber(body.quantity, 'quantity', { min: 0, max: 10000, integer: true });
  }
  if (body.categoryId !== undefined) {
    update.categoryId = toObjectId(body.categoryId, 'categoryId');
  }
  if (body.condition !== undefined) {
    update.condition = requireEnum(body.condition, 'condition', LISTING_CONDITIONS);
  }
  if (body.location !== undefined) {
    update.location = requireString(body.location, 'location', { min: 2, max: 120 });
  }
  if (body.status !== undefined) {
    update.status = requireEnum(body.status, 'status', LISTING_STATUSES);
  }

  update.updatedAt = new Date();
  return { update, contentChanged };
}

/** Reads the public browsing filters from the query string. */
export function buildBrowseFilter(query) {
  const filter = { ...PUBLIC_LISTING_FILTER };

  if (typeof query.category === 'string' && query.category.trim()) {
    filter.categoryId = toObjectId(query.category.trim(), 'category');
  }

  const condition = optionalEnum(query.condition, 'condition', LISTING_CONDITIONS);
  if (condition) filter.condition = condition;

  const location = optionalString(query.location, 'location', { max: 120 });
  if (location) {
    filter.location = { $regex: location.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  }

  // Optional: let the frontend ask for in-stock items only.
  if (query.inStock === 'true') {
    filter.quantity = { $gt: 0 };
  }

  const priceFilter = {};
  if (query.minPrice !== undefined && query.minPrice !== '') {
    priceFilter.$gte = requireNumber(query.minPrice, 'minPrice', { min: 0 });
  }
  if (query.maxPrice !== undefined && query.maxPrice !== '') {
    priceFilter.$lte = requireNumber(query.maxPrice, 'maxPrice', { min: 0 });
  }
  if (Object.keys(priceFilter).length > 0) {
    filter.price = priceFilter;
  }

  // Keyword search across title and description.
  if (typeof query.search === 'string' && query.search.trim()) {
    const safeSearch = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { title: { $regex: safeSearch, $options: 'i' } },
      { description: { $regex: safeSearch, $options: 'i' } },
    ];
  }

  return filter;
}

/** Maps a sort keyword to a MongoDB sort document. */
export function buildSort(sortKey) {
  const sortOptions = {
    newest: { createdAt: -1 },
    oldest: { createdAt: 1 },
    price_asc: { price: 1 },
    price_desc: { price: -1 },
    title_asc: { title: 1 },
  };

  if (sortKey !== undefined && sortKey !== '' && !sortOptions[sortKey]) {
    throw badRequest(`sort must be one of: ${Object.keys(sortOptions).join(', ')}`);
  }
  return sortOptions[sortKey] || sortOptions.newest;
}

/**
 * Average rating and review count for many listings at once.
 *
 * One grouped query covers a whole page of listing cards, so the frontend does
 * not need a separate summary request per card. Only visible reviews count.
 */
export async function getReviewSummariesByListing(listingIds) {
  if (listingIds.length === 0) return new Map();

  const summaries = await collections
    .reviews()
    .aggregate([
      { $match: { listingId: { $in: listingIds }, status: 'visible' } },
      {
        $group: {
          _id: '$listingId',
          averageRating: { $avg: '$rating' },
          totalReviews: { $sum: 1 },
        },
      },
    ])
    .toArray();

  return new Map(
    summaries.map((summary) => [
      summary._id.toString(),
      {
        averageRating: Math.round(summary.averageRating * 10) / 10,
        totalReviews: summary.totalReviews,
      },
    ]),
  );
}

/**
 * Attaches category, seller, availability and review summary to listings.
 * Done with a few batched queries rather than a $lookup to keep it readable,
 * and so a page of listing cards costs a fixed number of queries.
 */
export async function attachListingRelations(listings) {
  if (listings.length === 0) return [];

  const categoryIds = [...new Set(listings.map((listing) => String(listing.categoryId)))];
  const sellerIds = [...new Set(listings.map((listing) => String(listing.sellerId)))];

  const [categories, sellers, summaryByListingId] = await Promise.all([
    collections
      .categories()
      .find({ _id: { $in: categoryIds.map((id) => toObjectId(id, 'categoryId')) } }, { projection: { name: 1, slug: 1 } })
      .toArray(),
    collections
      .users()
      .find({ _id: { $in: sellerIds.map((id) => toObjectId(id, 'sellerId')) } }, { projection: { name: 1, image: 1, shopName: 1 } })
      .toArray(),
    getReviewSummariesByListing(listings.map((listing) => listing._id)),
  ]);

  const categoryById = new Map(categories.map((category) => [category._id.toString(), category]));
  const sellerById = new Map(sellers.map((seller) => [seller._id.toString(), seller]));

  return listings.map((listing) =>
    withAvailability({
      ...listing,
      category: categoryById.get(String(listing.categoryId)) || null,
      // Only non-sensitive seller details are exposed publicly.
      seller: sellerById.get(String(listing.sellerId)) || null,
      reviewSummary: summaryByListingId.get(listing._id.toString()) || { averageRating: 0, totalReviews: 0 },
    }),
  );
}
