import { collections } from '../../config/db.js';
import { asyncHandler, notFound, badRequest, forbidden, conflict } from '../../utils/apiError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { toObjectId, getPagination, requireEnum } from '../../utils/validate.js';
import { isOwnerOrAdmin } from '../../middleware/auth.js';
import { reviewsCollection, buildReview, getRatingSummary, REVIEW_STATUSES } from './model.js';

/**
 * Buyer: review a purchase.
 *
 * The review is attached to an order, and that order must belong to the
 * reviewer, be paid and be completed. This is what prevents reviews from
 * people who never bought the item.
 */
export const createReview = asyncHandler(async (req, res) => {
  const orderId = toObjectId(req.body.orderId, 'orderId');

  const order = await collections.orders().findOne({ _id: orderId });
  if (!order) throw notFound('Order not found');

  if (String(order.buyerId) !== req.user.id) {
    throw forbidden('You can only review your own purchases');
  }
  if (order.paymentStatus !== 'paid') {
    throw badRequest('You can only review an order that has been paid');
  }
  if (order.status !== 'completed') {
    throw badRequest(`You can only review a completed order. This order is "${order.status}".`);
  }

  const existing = await reviewsCollection().findOne({ orderId, reviewerId: req.user._id });
  if (existing) throw conflict('You have already reviewed this order');

  const review = buildReview({ body: req.body, order, reviewerId: req.user._id });
  const result = await reviewsCollection().insertOne(review);

  sendSuccess(res, 201, { _id: result.insertedId, ...review });
});

/**
 * Attaches the reviewer, the listing and the seller, so a review card can show
 * the product name, the seller name, the rating and the comment together.
 *
 * Reviewers and sellers both live in the 'user' collection, so one user query
 * covers both. Nothing is denormalised into the review document: these details
 * are read from the existing listingId and sellerId references on each request.
 * A deleted listing or user resolves to null instead of breaking the response.
 */
async function attachReviewContext(reviews) {
  if (reviews.length === 0) return [];

  const userIds = [
    ...new Set(reviews.flatMap((review) => [String(review.reviewerId), String(review.sellerId)])),
  ];
  const listingIds = [...new Set(reviews.map((review) => String(review.listingId)))];

  const [users, listings] = await Promise.all([
    collections
      .users()
      .find(
        { _id: { $in: userIds.map((id) => toObjectId(id, 'user id')) } },
        { projection: { name: 1, image: 1, shopName: 1 } },
      )
      .toArray(),
    // Only the title is needed. Listing images are deliberately left out.
    collections
      .listings()
      .find(
        { _id: { $in: listingIds.map((id) => toObjectId(id, 'listing id')) } },
        { projection: { title: 1 } },
      )
      .toArray(),
  ]);

  const userById = new Map(users.map((user) => [user._id.toString(), user]));
  const listingById = new Map(listings.map((listing) => [listing._id.toString(), listing]));

  return reviews.map((review) => {
    const listing = listingById.get(String(review.listingId));
    const seller = userById.get(String(review.sellerId));
    const reviewer = userById.get(String(review.reviewerId));

    return {
      ...review,
      listing: listing ? { _id: listing._id, title: listing.title } : null,
      seller: seller ? { _id: seller._id, name: seller.name, shopName: seller.shopName || '' } : null,
      reviewer: reviewer ? { _id: reviewer._id, name: reviewer.name, image: reviewer.image || '' } : null,
    };
  });
}

/** Public: reviews for one listing, with a rating summary. */
export const getListingReviews = asyncHandler(async (req, res) => {
  const listingId = toObjectId(req.params.listingId, 'listing id');
  const { page, limit, skip } = getPagination(req.query);

  const filter = { listingId, status: 'visible' };

  const [reviews, total, summary] = await Promise.all([
    reviewsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    reviewsCollection().countDocuments(filter),
    getRatingSummary({ listingId }),
  ]);

  sendPaginated(res, await attachReviewContext(reviews), { page, limit, total }, { summary });
});

/** Public: a listing's rating summary on its own. */
export const getListingRatingSummary = asyncHandler(async (req, res) => {
  const listingId = toObjectId(req.params.listingId, 'listing id');
  sendSuccess(res, 200, await getRatingSummary({ listingId }));
});

/** Public: reviews for everything a seller has sold. */
export const getSellerReviews = asyncHandler(async (req, res) => {
  const sellerId = toObjectId(req.params.sellerId, 'seller id');
  const { page, limit, skip } = getPagination(req.query);

  const filter = { sellerId, status: 'visible' };

  const [reviews, total] = await Promise.all([
    reviewsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    reviewsCollection().countDocuments(filter),
  ]);

  sendPaginated(res, await attachReviewContext(reviews), { page, limit, total });
});

/** Public: a seller's rating summary. */
export const getSellerRatingSummary = asyncHandler(async (req, res) => {
  const sellerId = toObjectId(req.params.sellerId, 'seller id');
  sendSuccess(res, 200, await getRatingSummary({ sellerId }));
});

/** The signed-in user's own reviews. */
export const getMyReviews = asyncHandler(async (req, res) => {
  const reviews = await reviewsCollection()
    .find({ reviewerId: req.user._id })
    .sort({ createdAt: -1 })
    .toArray();

  sendSuccess(res, 200, await attachReviewContext(reviews));
});

/** Reviewer or admin: delete a review. */
export const deleteReview = asyncHandler(async (req, res) => {
  const reviewId = toObjectId(req.params.id, 'review id');

  const review = await reviewsCollection().findOne({ _id: reviewId });
  if (!review) throw notFound('Review not found');

  if (!isOwnerOrAdmin(req.user, review.reviewerId)) {
    throw forbidden('You can only delete your own review');
  }

  await reviewsCollection().deleteOne({ _id: reviewId });
  sendSuccess(res, 200, { _id: reviewId, deleted: true });
});

/** Admin: every review, including hidden ones. */
export const getAllReviews = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const filter = {};
  if (typeof req.query.status === 'string') {
    filter.status = requireEnum(req.query.status, 'status', REVIEW_STATUSES);
  }

  const [reviews, total] = await Promise.all([
    reviewsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    reviewsCollection().countDocuments(filter),
  ]);

  sendPaginated(res, await attachReviewContext(reviews), { page, limit, total });
});

/** Admin: hide or restore a review. */
export const moderateReview = asyncHandler(async (req, res) => {
  const reviewId = toObjectId(req.params.id, 'review id');
  const status = requireEnum(req.body.status, 'status', REVIEW_STATUSES);

  const updated = await reviewsCollection().findOneAndUpdate(
    { _id: reviewId },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!updated) throw notFound('Review not found');

  sendSuccess(res, 200, updated);
});
