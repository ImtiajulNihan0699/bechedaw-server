import { collections } from '../../config/db.js';
import { asyncHandler, notFound, badRequest, forbidden } from '../../utils/apiError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { toObjectId, getPagination, requireEnum, optionalString } from '../../utils/validate.js';
import { isOwnerOrAdmin } from '../../middleware/auth.js';
import { ACTIVE_ORDER_STATUSES } from '../orders/model.js';
import {
  listingsCollection,
  buildListing,
  buildListingUpdate,
  buildBrowseFilter,
  buildSort,
  attachListingRelations,
  LISTING_STATUSES,
  MODERATION_STATUSES,
  isPubliclyVisible,
  withAvailability,
  toPublicListing,
  PUBLIC_LISTING_PROJECTION,
} from './model.js';

/** Public: browse approved, active listings with search, filters and sorting. */
export const getPublicListings = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = buildBrowseFilter(req.query);
  const sort = buildSort(req.query.sort);

  const [listings, total] = await Promise.all([
    listingsCollection()
      .find(filter, { projection: PUBLIC_LISTING_PROJECTION })
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .toArray(),
    listingsCollection().countDocuments(filter),
  ]);

  sendPaginated(res, await attachListingRelations(listings), { page, limit, total });
});

/**
 * Public: a single listing.
 * Listings that are not publicly visible are only returned to their owner
 * or to an admin.
 */
export const getListingById = asyncHandler(async (req, res) => {
  const listing = await listingsCollection().findOne({ _id: toObjectId(req.params.id, 'listing id') });
  if (!listing) throw notFound('Listing not found');

  if (!isPubliclyVisible(listing) && !isOwnerOrAdmin(req.user, listing.sellerId)) {
    throw notFound('Listing not found');
  }

  // Owners and admins see the full record, including the moderation note.
  // Everyone else gets the public field set only.
  const visibleListing = isOwnerOrAdmin(req.user, listing.sellerId) ? listing : toPublicListing(listing);

  const [withRelations] = await attachListingRelations([visibleListing]);
  sendSuccess(res, 200, withRelations);
});

/** Approved seller: create a listing. */
export const createListing = asyncHandler(async (req, res) => {
  const listing = buildListing(req.body, req.user._id);

  const category = await collections.categories().findOne({ _id: listing.categoryId });
  if (!category) throw badRequest('That category does not exist');
  if (category.isActive === false) throw badRequest('That category is not active');

  const result = await listingsCollection().insertOne(listing);
  sendSuccess(res, 201, { _id: result.insertedId, ...listing });
});

/** Seller: their own listings, whatever the status. */
export const getMyListings = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const filter = { sellerId: req.user._id };
  if (typeof req.query.status === 'string') {
    filter.status = requireEnum(req.query.status, 'status', LISTING_STATUSES);
  }
  if (typeof req.query.moderationStatus === 'string') {
    filter.moderationStatus = requireEnum(req.query.moderationStatus, 'moderationStatus', MODERATION_STATUSES);
  }

  const [listings, total] = await Promise.all([
    listingsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    listingsCollection().countDocuments(filter),
  ]);

  sendPaginated(res, await attachListingRelations(listings), { page, limit, total });
});

/** Loads a listing and confirms the caller may change it. */
async function findOwnedListing(listingId, user) {
  const listing = await listingsCollection().findOne({ _id: listingId });
  if (!listing) throw notFound('Listing not found');

  if (!isOwnerOrAdmin(user, listing.sellerId)) {
    throw forbidden('You can only manage your own listings');
  }
  return listing;
}

/**
 * Seller: edit their own listing.
 * Changing the title, description or images sends the listing back for
 * moderation, so approved content cannot be swapped out afterwards.
 */
export const updateListing = asyncHandler(async (req, res) => {
  const listingId = toObjectId(req.params.id, 'listing id');
  const listing = await findOwnedListing(listingId, req.user);

  const { update, contentChanged } = buildListingUpdate(req.body);

  if (Object.keys(update).length === 1) {
    throw badRequest('Provide at least one field to update');
  }

  // Restocking a sold-out listing brings it back on sale. The moderation
  // status is untouched, so no admin re-approval is needed.
  if (update.quantity !== undefined && update.quantity > 0 && listing.status === 'sold' && update.status === undefined) {
    update.status = 'active';
  }

  if (contentChanged && req.user.role !== 'admin') {
    update.moderationStatus = 'pending';
    update.moderationNote = 'Re-submitted for moderation after an edit';
  }

  if (update.categoryId) {
    const category = await collections.categories().findOne({ _id: update.categoryId });
    if (!category) throw badRequest('That category does not exist');
  }

  const updated = await listingsCollection().findOneAndUpdate(
    { _id: listingId },
    { $set: update },
    { returnDocument: 'after' },
  );

  sendSuccess(res, 200, withAvailability(updated));
});

/** Seller: mark a listing active, inactive or sold. */
export const updateListingStatus = asyncHandler(async (req, res) => {
  const listingId = toObjectId(req.params.id, 'listing id');
  await findOwnedListing(listingId, req.user);

  const status = requireEnum(req.body.status, 'status', LISTING_STATUSES);

  const updated = await listingsCollection().findOneAndUpdate(
    { _id: listingId },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );

  sendSuccess(res, 200, withAvailability(updated));
});

/** Seller or admin: delete a listing, unless orders already reference it. */
export const deleteListing = asyncHandler(async (req, res) => {
  const listingId = toObjectId(req.params.id, 'listing id');
  await findOwnedListing(listingId, req.user);

  // Orders keep a snapshot of the listing, but deleting one that is mid-order
  // would break the buyer's history, so it is blocked.
  const activeOrders = await collections.orders().countDocuments({
    listingId,
    status: { $in: ACTIVE_ORDER_STATUSES },
  });
  if (activeOrders > 0) {
    throw badRequest(
      `This listing has ${activeOrders} order(s) in progress. Mark it inactive instead of deleting it.`,
    );
  }

  await listingsCollection().deleteOne({ _id: listingId });
  sendSuccess(res, 200, { _id: listingId, deleted: true });
});

/** Admin: every listing, with filters for the moderation queue. */
export const getAllListingsForAdmin = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const filter = {};
  if (typeof req.query.status === 'string') {
    filter.status = requireEnum(req.query.status, 'status', LISTING_STATUSES);
  }
  if (typeof req.query.moderationStatus === 'string') {
    filter.moderationStatus = requireEnum(req.query.moderationStatus, 'moderationStatus', MODERATION_STATUSES);
  }
  if (typeof req.query.seller === 'string' && req.query.seller.trim()) {
    filter.sellerId = toObjectId(req.query.seller.trim(), 'seller');
  }

  const [listings, total] = await Promise.all([
    listingsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    listingsCollection().countDocuments(filter),
  ]);

  sendPaginated(res, await attachListingRelations(listings), { page, limit, total });
});

/**
 * Admin: moderate a listing.
 * 'approved' publishes it, 'rejected' hides it from the public listing feed.
 */
export const moderateListing = asyncHandler(async (req, res) => {
  const listingId = toObjectId(req.params.id, 'listing id');
  const moderationStatus = requireEnum(req.body.moderationStatus, 'moderationStatus', MODERATION_STATUSES);
  const moderationNote = optionalString(req.body.moderationNote, 'moderationNote', { max: 500 }) || '';

  const update = { moderationStatus, moderationNote, updatedAt: new Date() };

  // A rejected listing is also taken out of circulation.
  if (moderationStatus === 'rejected') {
    update.status = 'inactive';
  }

  const updated = await listingsCollection().findOneAndUpdate(
    { _id: listingId },
    { $set: update },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('Listing not found');

  sendSuccess(res, 200, withAvailability(updated));
});
