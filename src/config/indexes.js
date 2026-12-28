import { collections } from './db.js';

/**
 * Creates the indexes the marketplace queries rely on.
 * createIndex is idempotent, so running this on every startup is safe.
 */
export async function createIndexes() {
  try {
    await collections.categories().createIndex({ slug: 1 }, { unique: true });
    await collections.categories().createIndex({ isActive: 1 });

    // Supports public browsing, seller dashboards and sorting.
    await collections.listings().createIndex({ status: 1, moderationStatus: 1 });
    await collections.listings().createIndex({ sellerId: 1 });
    await collections.listings().createIndex({ categoryId: 1 });
    await collections.listings().createIndex({ price: 1 });
    await collections.listings().createIndex({ createdAt: -1 });
    // Powers keyword search on ?search=
    await collections.listings().createIndex({ title: 'text', description: 'text' });

    await collections.orders().createIndex({ buyerId: 1, createdAt: -1 });
    await collections.orders().createIndex({ sellerId: 1, createdAt: -1 });
    await collections.orders().createIndex({ listingId: 1 });
    await collections.orders().createIndex({ status: 1 });

    await collections.payments().createIndex({ stripeSessionId: 1 }, { unique: true });
    await collections.payments().createIndex({ orderId: 1 });
    await collections.payments().createIndex({ buyerId: 1 });

    await collections.reviews().createIndex({ listingId: 1, createdAt: -1 });
    await collections.reviews().createIndex({ sellerId: 1, createdAt: -1 });
    // One review per buyer per order.
    await collections.reviews().createIndex({ orderId: 1, reviewerId: 1 }, { unique: true });

    await collections.sellerApplications().createIndex({ userId: 1, createdAt: -1 });
    await collections.sellerApplications().createIndex({ status: 1 });
    // A user may only ever have one application waiting for review.
    await collections.sellerApplications().createIndex(
      { userId: 1 },
      { unique: true, partialFilterExpression: { status: 'pending' } },
    );

    console.log('Database indexes are ready.');
  } catch (error) {
    // A failing index should not stop the server from serving requests.
    console.error('Failed to create indexes:', error.message);
  }
}
