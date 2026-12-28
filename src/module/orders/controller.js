import { collections } from '../../config/db.js';
import { asyncHandler, notFound, badRequest, forbidden } from '../../utils/apiError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { toObjectId, getPagination, requireNumber, requireEnum } from '../../utils/validate.js';
import { PUBLIC_LISTING_FILTER } from '../listings/model.js';
import {
  ordersCollection,
  buildOrder,
  buildShippingAddress,
  ORDER_STATUSES,
  SELLER_TRANSITIONS,
  BUYER_TRANSITIONS,
} from './model.js';

/**
 * Buyer: create an order.
 * Availability, ownership, quantity and price are all re-checked against the
 * database. The frontend cannot influence the amount.
 */
export const createOrder = asyncHandler(async (req, res) => {
  const listingId = toObjectId(req.body.listingId, 'listingId');
  const quantity = requireNumber(req.body.quantity === undefined ? 1 : req.body.quantity, 'quantity', {
    min: 1,
    max: 1000,
    integer: true,
  });
  const shippingAddress = buildShippingAddress(req.body);

  const listing = await collections.listings().findOne({ _id: listingId });
  if (!listing) throw notFound('Listing not found');

  // The item must be publicly on sale.
  if (listing.status !== PUBLIC_LISTING_FILTER.status || listing.moderationStatus !== PUBLIC_LISTING_FILTER.moderationStatus) {
    throw badRequest('This listing is not available for purchase');
  }
  if (String(listing.sellerId) === req.user.id) {
    throw badRequest('You cannot buy your own listing');
  }
  if (listing.quantity < quantity) {
    throw badRequest(`Only ${listing.quantity} item(s) left in stock`);
  }

  const order = buildOrder({ listing, buyerId: req.user._id, quantity, shippingAddress });
  const result = await ordersCollection().insertOne(order);

  sendSuccess(res, 201, { _id: result.insertedId, ...order });
});

/** Buyer: their own orders. */
export const getMyOrders = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const filter = { buyerId: req.user._id };
  if (typeof req.query.status === 'string') {
    filter.status = requireEnum(req.query.status, 'status', ORDER_STATUSES);
  }

  const [orders, total] = await Promise.all([
    ordersCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    ordersCollection().countDocuments(filter),
  ]);

  sendPaginated(res, orders, { page, limit, total });
});

/** Seller: orders placed against their own listings. */
export const getSellerOrders = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const filter = { sellerId: req.user._id };
  if (typeof req.query.status === 'string') {
    filter.status = requireEnum(req.query.status, 'status', ORDER_STATUSES);
  }

  const [orders, total] = await Promise.all([
    ordersCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    ordersCollection().countDocuments(filter),
  ]);

  sendPaginated(res, orders, { page, limit, total });
});

/** Admin: every order. */
export const getAllOrders = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const filter = {};
  if (typeof req.query.status === 'string') {
    filter.status = requireEnum(req.query.status, 'status', ORDER_STATUSES);
  }

  const [orders, total] = await Promise.all([
    ordersCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    ordersCollection().countDocuments(filter),
  ]);

  sendPaginated(res, orders, { page, limit, total });
});

/** Only the buyer, the seller on the order, or an admin may see it. */
function assertCanViewOrder(order, user) {
  if (user.role === 'admin') return;
  if (String(order.buyerId) === user.id) return;
  if (String(order.sellerId) === user.id) return;
  throw forbidden('You do not have access to this order');
}

/** Buyer, seller or admin: order details. */
export const getOrderById = asyncHandler(async (req, res) => {
  const order = await ordersCollection().findOne({ _id: toObjectId(req.params.id, 'order id') });
  if (!order) throw notFound('Order not found');

  assertCanViewOrder(order, req.user);

  const payment = await collections
    .payments()
    .findOne({ orderId: order._id }, { projection: { stripeSessionId: 1, status: 1, amount: 1, currency: 1, createdAt: 1 } });

  sendSuccess(res, 200, { ...order, payment: payment || null });
});

/**
 * Update an order's status.
 * The allowed next statuses depend on who is asking and on the current status,
 * so an order cannot be moved backwards or by an unrelated user.
 */
export const updateOrderStatus = asyncHandler(async (req, res) => {
  const orderId = toObjectId(req.params.id, 'order id');
  const status = requireEnum(req.body.status, 'status', ORDER_STATUSES);

  const order = await ordersCollection().findOne({ _id: orderId });
  if (!order) throw notFound('Order not found');

  const isAdmin = req.user.role === 'admin';
  const isSeller = String(order.sellerId) === req.user.id;
  const isBuyer = String(order.buyerId) === req.user.id;

  if (!isAdmin && !isSeller && !isBuyer) {
    throw forbidden('You do not have access to this order');
  }

  // Admins may set any status; everyone else follows the transition table.
  if (!isAdmin) {
    const allowedTransitions = isSeller ? SELLER_TRANSITIONS : BUYER_TRANSITIONS;
    const allowedNext = allowedTransitions[order.status] || [];

    if (!allowedNext.includes(status)) {
      throw badRequest(
        `A ${isSeller ? 'seller' : 'buyer'} cannot change an order from "${order.status}" to "${status}".` +
          (allowedNext.length ? ` Allowed: ${allowedNext.join(', ')}.` : ''),
      );
    }
  }

  const updated = await ordersCollection().findOneAndUpdate(
    { _id: orderId },
    { $set: { status, updatedAt: new Date() } },
    { returnDocument: 'after' },
  );

  sendSuccess(res, 200, updated);
});
