import { collections } from '../../config/db.js';
import { requireString, requireNumber } from '../../utils/validate.js';

export const reviewsCollection = () => collections.reviews();

export const REVIEW_STATUSES = ['visible', 'hidden'];

/** Builds a review tied to the order that proves the purchase happened. */
export function buildReview({ body, order, reviewerId }) {
  const now = new Date();

  return {
    orderId: order._id,
    listingId: order.listingId,
    sellerId: order.sellerId,
    reviewerId,
    rating: requireNumber(body.rating, 'rating', { min: 1, max: 5, integer: true }),
    comment: requireString(body.comment, 'comment', { min: 3, max: 1000 }),
    status: 'visible',
    createdAt: now,
    updatedAt: now,
  };
}

/** Average rating and review count for a listing or a seller. */
export async function getRatingSummary(matchFilter) {
  const [summary] = await reviewsCollection()
    .aggregate([
      { $match: { ...matchFilter, status: 'visible' } },
      { $group: { _id: null, averageRating: { $avg: '$rating' }, totalReviews: { $sum: 1 } } },
    ])
    .toArray();

  if (!summary) {
    return { averageRating: 0, totalReviews: 0 };
  }
  return {
    averageRating: Math.round(summary.averageRating * 10) / 10,
    totalReviews: summary.totalReviews,
  };
}
