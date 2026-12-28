import { collections } from '../../config/db.js';
import { requireString, optionalString } from '../../utils/validate.js';

export const ordersCollection = () => collections.orders();

export const ORDER_STATUSES = [
  'pending_payment',
  'paid',
  'processing',
  'shipped',
  'completed',
  'cancelled',
];

export const PAYMENT_STATUSES = ['unpaid', 'paid', 'failed'];

/** Statuses that mean the order is still live and holding the item. */
export const ACTIVE_ORDER_STATUSES = ['pending_payment', 'paid', 'processing', 'shipped'];

/**
 * Who may move an order into which status.
 * Keyed by current status so an order can never jump backwards.
 */
export const SELLER_TRANSITIONS = {
  paid: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['completed'],
};

export const BUYER_TRANSITIONS = {
  pending_payment: ['cancelled'],
  shipped: ['completed'],
};

/** Validates the shipping details supplied by the buyer. */
export function buildShippingAddress(body) {
  const shipping = body.shippingAddress || {};

  return {
    fullName: requireString(shipping.fullName, 'shippingAddress.fullName', { min: 2, max: 80 }),
    phone: requireString(shipping.phone, 'shippingAddress.phone', { min: 6, max: 30 }),
    addressLine: requireString(shipping.addressLine, 'shippingAddress.addressLine', { min: 5, max: 300 }),
    city: requireString(shipping.city, 'shippingAddress.city', { min: 2, max: 80 }),
    postalCode: optionalString(shipping.postalCode, 'shippingAddress.postalCode', { max: 20 }) || '',
    note: optionalString(shipping.note, 'shippingAddress.note', { max: 300 }) || '',
  };
}

/**
 * Builds the order document.
 * unitPrice, totalAmount and currency all come from the listing record in the
 * database. Nothing about the price is read from the request body.
 */
export function buildOrder({ listing, buyerId, quantity, shippingAddress }) {
  const now = new Date();
  const unitPrice = listing.price;
  const totalAmount = Math.round(unitPrice * quantity * 100) / 100;

  return {
    listingId: listing._id,
    buyerId,
    sellerId: listing.sellerId,

    // Snapshot of what was bought, so history survives listing edits.
    listingTitle: listing.title,
    listingImage: listing.images && listing.images[0] ? listing.images[0] : '',
    unitPrice,
    quantity,
    totalAmount,
    currency: listing.currency,

    status: 'pending_payment',
    paymentStatus: 'unpaid',
    shippingAddress,

    createdAt: now,
    updatedAt: now,
  };
}
