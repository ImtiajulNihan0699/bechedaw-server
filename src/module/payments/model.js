import { collections } from '../../config/db.js';

export const paymentsCollection = () => collections.payments();

export const PAYMENT_RECORD_STATUSES = ['created', 'paid', 'failed', 'expired'];

/**
 * Currencies Stripe treats as having no minor unit.
 * Everything else, including BDT, uses 2 decimal places.
 */
const ZERO_DECIMAL_CURRENCIES = [
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga',
  'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
];

/** Converts a stored price into the integer minor-unit amount Stripe expects. */
export function toMinorUnits(amount, currency) {
  if (ZERO_DECIMAL_CURRENCIES.includes(currency.toLowerCase())) {
    return Math.round(amount);
  }
  return Math.round(amount * 100);
}

/** Converts a Stripe minor-unit amount back into major units. */
export function fromMinorUnits(amount, currency) {
  if (ZERO_DECIMAL_CURRENCIES.includes(currency.toLowerCase())) {
    return amount;
  }
  return amount / 100;
}

/** Builds the payment record written when a Checkout Session is created. */
export function buildPaymentRecord({ order, session }) {
  const now = new Date();

  return {
    orderId: order._id,
    buyerId: order.buyerId,
    sellerId: order.sellerId,
    stripeSessionId: session.id,
    stripePaymentIntentId: null,
    amount: order.totalAmount,
    currency: order.currency,
    status: 'created',
    createdAt: now,
    updatedAt: now,
  };
}
