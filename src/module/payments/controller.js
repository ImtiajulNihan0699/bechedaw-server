import { collections } from '../../config/db.js';
import { env } from '../../config/env.js';
import { getStripe } from '../../config/stripe.js';
import { asyncHandler, notFound, badRequest, forbidden, ApiError } from '../../utils/apiError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { toObjectId, getPagination, requireString } from '../../utils/validate.js';
import { paymentsCollection, buildPaymentRecord, toMinorUnits } from './model.js';

/**
 * Buyer: create a Stripe Checkout Session for one of their own orders.
 *
 * The payable amount is read from the order, which was itself computed from
 * the listing record in the database. No amount from the frontend is used.
 */
export const createCheckoutSession = asyncHandler(async (req, res) => {
  const orderId = toObjectId(req.body.orderId, 'orderId');

  const order = await collections.orders().findOne({ _id: orderId });
  if (!order) throw notFound('Order not found');

  if (String(order.buyerId) !== req.user.id) {
    throw forbidden('You can only pay for your own orders');
  }
  if (order.paymentStatus === 'paid') {
    throw badRequest('This order has already been paid');
  }
  if (order.status !== 'pending_payment') {
    throw badRequest(`This order cannot be paid because its status is "${order.status}"`);
  }

  const stripe = getStripe();
  // First configured origin (CLIENT_URL) is where Stripe sends the buyer back.
  const frontendUrl = env.allowedOrigins[0];
  if (!frontendUrl) {
    throw new ApiError(503, 'Payments are not configured on this server (CLIENT_URL is missing)');
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    // price_data is built per order because every listing has its own price.
    line_items: [
      {
        quantity: order.quantity,
        price_data: {
          currency: order.currency,
          unit_amount: toMinorUnits(order.unitPrice, order.currency),
          product_data: {
            name: order.listingTitle,
            ...(order.listingImage ? { images: [order.listingImage] } : {}),
          },
        },
      },
    ],
    success_url: `${frontendUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${frontendUrl}/payment/cancel?orderId=${order._id.toString()}`,
    // Taken from the verified user record loaded by requireAuth, never from
    // the request body, so the buyer cannot present someone else's email.
    customer_email: req.user.email,
    client_reference_id: order._id.toString(),
    metadata: {
      orderId: order._id.toString(),
      buyerId: order.buyerId.toString(),
    },
  });

  await paymentsCollection().insertOne(buildPaymentRecord({ order, session }));

  sendSuccess(res, 201, {
    sessionId: session.id,
    url: session.url,
    orderId: order._id,
    amount: order.totalAmount,
    currency: order.currency,
  });
});

/**
 * Buyer: confirm a payment after returning from Stripe.
 *
 * The session is retrieved directly from Stripe and every important field is
 * checked against our own records before the order is marked paid.
 */
export const verifyPayment = asyncHandler(async (req, res) => {
  const sessionId = requireString(req.body.sessionId, 'sessionId', { max: 200 });

  const payment = await paymentsCollection().findOne({ stripeSessionId: sessionId });
  if (!payment) throw notFound('No payment record exists for this Checkout Session');

  if (String(payment.buyerId) !== req.user.id) {
    throw forbidden('You can only verify your own payments');
  }

  const stripe = getStripe();
  const session = await stripe.checkout.sessions.retrieve(sessionId);

  // The session must belong to the order we think it does.
  if (!session.metadata || session.metadata.orderId !== payment.orderId.toString()) {
    throw badRequest('This Checkout Session does not belong to the expected order');
  }

  const order = await collections.orders().findOne({ _id: payment.orderId });
  if (!order) throw notFound('Order not found');

  /**
   * A cancelled order must never come back as paid.
   *
   * The buyer can cancel while the Stripe page is still open, so this is
   * checked here rather than only at checkout creation. It is deliberately
   * checked before the Stripe payment_status branch, so a cancelled order is
   * refused whatever Stripe reports.
   */
  if (order.status === 'cancelled') {
    throw new ApiError(
      409,
      'This order was cancelled and cannot be marked as paid. If you were charged, contact support for a refund.',
    );
  }

  if (session.payment_status !== 'paid') {
    await paymentsCollection().updateOne(
      { stripeSessionId: sessionId, status: 'created' },
      { $set: { status: 'failed', updatedAt: new Date() } },
    );
    throw new ApiError(402, `Payment is not complete. Stripe reports payment_status "${session.payment_status}".`);
  }

  // Amount and currency must match what we asked Stripe to charge.
  const expectedAmount = toMinorUnits(order.totalAmount, order.currency);
  if (session.amount_total !== expectedAmount) {
    throw badRequest('The amount paid does not match the order total');
  }
  if (session.currency !== order.currency) {
    throw badRequest('The currency paid does not match the order currency');
  }

  const now = new Date();
  let stockReserved = true;

  /**
   * Claim the payment atomically. Only the first verification call gets
   * modifiedCount 1, so repeated calls cannot decrement stock twice.
   */
  const claim = await paymentsCollection().updateOne(
    { stripeSessionId: sessionId, status: { $ne: 'paid' } },
    {
      $set: {
        status: 'paid',
        stripePaymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
        paidAt: now,
        updatedAt: now,
      },
    },
  );

  if (claim.modifiedCount === 1) {
    /**
     * Reduce stock now that the item is actually sold.
     *
     * The quantity guard makes this a single atomic compare-and-set: if two
     * buyers both pay for the last unit, only one update matches and stock can
     * never fall below zero. The moderation status is deliberately left
     * untouched, because running out of stock makes a listing unavailable, not
     * unapproved, and it stays visible in the public browse results.
     */
    const stockClaim = await collections.listings().updateOne(
      { _id: order.listingId, quantity: { $gte: order.quantity } },
      { $inc: { quantity: -order.quantity }, $set: { updatedAt: now } },
    );
    stockReserved = stockClaim.modifiedCount === 1;

    /**
     * The payment itself is real either way, so the order is marked paid. When
     * stock could not be reserved the order is flagged instead of silently
     * shipping an item that is not there; refunding it is an admin decision,
     * not something this endpoint should attempt.
     */
    await collections.orders().updateOne(
      { _id: order._id },
      {
        $set: {
          status: 'paid',
          paymentStatus: 'paid',
          paidAt: now,
          updatedAt: now,
          ...(stockReserved ? {} : { stockShortfall: true }),
        },
      },
    );

    if (!stockReserved) {
      await paymentsCollection().updateOne(
        { stripeSessionId: sessionId },
        { $set: { needsReview: true, updatedAt: now } },
      );
      console.warn(
        `Stock shortfall on order ${order._id.toString()}: paid but only ` +
          'fewer units remained. Flagged for manual review.',
      );
    }
  }

  const updatedOrder = await collections.orders().findOne({ _id: order._id });
  const updatedPayment = await paymentsCollection().findOne({ stripeSessionId: sessionId });

  sendSuccess(res, 200, {
    verified: true,
    // false on every repeat call, so the caller can tell a fresh confirmation
    // from a replay without the second call changing anything.
    alreadyVerified: claim.modifiedCount === 0,
    stockReserved,
    order: updatedOrder,
    payment: updatedPayment,
  });
});

/** Buyer: their own payment records. */
export const getMyPayments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { buyerId: req.user._id };

  const [payments, total] = await Promise.all([
    paymentsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    paymentsCollection().countDocuments(filter),
  ]);

  sendPaginated(res, payments, { page, limit, total });
});

/** Buyer, the order's seller, or an admin: the payment for one order. */
export const getPaymentByOrder = asyncHandler(async (req, res) => {
  const orderId = toObjectId(req.params.orderId, 'order id');

  const order = await collections.orders().findOne({ _id: orderId });
  if (!order) throw notFound('Order not found');

  const isAdmin = req.user.role === 'admin';
  const isBuyer = String(order.buyerId) === req.user.id;
  const isSeller = String(order.sellerId) === req.user.id;
  if (!isAdmin && !isBuyer && !isSeller) {
    throw forbidden('You do not have access to this payment');
  }

  const payment = await paymentsCollection().findOne({ orderId });
  if (!payment) throw notFound('No payment has been started for this order');

  sendSuccess(res, 200, payment);
});

/** Admin: every payment record. */
export const getAllPayments = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const [payments, total] = await Promise.all([
    paymentsCollection().find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    paymentsCollection().countDocuments({}),
  ]);

  sendPaginated(res, payments, { page, limit, total });
});
