import { collections } from '../../config/db.js';
import { PUBLIC_LISTING_FILTER } from '../listings/model.js';

/** Words too common to be useful when searching listings. */
const STOP_WORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'can', 'could',
  'i', 'me', 'my', 'you', 'your', 'we', 'us', 'it', 'its', 'and', 'or', 'but', 'for',
  'to', 'of', 'in', 'on', 'at', 'by', 'with', 'from', 'about', 'any', 'some', 'what',
  'which', 'who', 'where', 'when', 'how', 'why', 'show', 'find', 'want', 'need',
  'looking', 'buy', 'sell', 'have', 'has', 'there', 'best', 'good', 'cheap', 'please',
]);

/** Pulls meaningful keywords out of the user's question. */
function extractKeywords(message) {
  return [...new Set(
    message
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 2 && !STOP_WORDS.has(word)),
  )].slice(0, 8);
}

/**
 * Finds listings that could answer the question.
 *
 * Only publicly visible listings are ever returned, and only non-sensitive
 * fields are selected, so the assistant can never see private data.
 */
export async function findRelevantListings(message, limit = 10) {
  const keywords = extractKeywords(message);

  const projection = {
    title: 1,
    description: 1,
    price: 1,
    currency: 1,
    condition: 1,
    location: 1,
    quantity: 1,
    categoryId: 1,
    createdAt: 1,
  };

  let listings = [];

  if (keywords.length > 0) {
    const safeKeywords = keywords.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    listings = await collections
      .listings()
      .find(
        {
          ...PUBLIC_LISTING_FILTER,
          $or: [
            { title: { $regex: safeKeywords.join('|'), $options: 'i' } },
            { description: { $regex: safeKeywords.join('|'), $options: 'i' } },
          ],
        },
        { projection },
      )
      .limit(limit)
      .toArray();
  }

  // Fall back to the newest listings so general questions still get real data.
  if (listings.length === 0) {
    listings = await collections
      .listings()
      .find(PUBLIC_LISTING_FILTER, { projection })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
  }

  return listings;
}

/** The category names the assistant is allowed to mention. */
export async function getCategoryNames() {
  const categories = await collections
    .categories()
    .find({ isActive: true }, { projection: { name: 1 } })
    .toArray();

  return categories.map((category) => category.name);
}

/** Turns listing documents into compact text for the prompt. */
export function formatListingsForPrompt(listings, categoryNames) {
  if (listings.length === 0) {
    return 'There are currently NO listings available in the marketplace.';
  }

  const lines = listings.map((listing, index) => {
    const shortDescription = String(listing.description || '').slice(0, 160).replace(/\s+/g, ' ');
    return [
      `${index + 1}. id=${listing._id.toString()}`,
      `title: ${listing.title}`,
      `price: ${listing.price} ${String(listing.currency || '').toUpperCase()}`,
      `condition: ${listing.condition}`,
      `location: ${listing.location}`,
      `in stock: ${listing.quantity}`,
      `description: ${shortDescription}`,
    ].join(' | ');
  });

  return [
    `Available categories: ${categoryNames.join(', ') || 'none yet'}`,
    '',
    'Listings currently for sale:',
    ...lines,
  ].join('\n');
}
