import { asyncHandler, notFound, badRequest, forbidden } from '../../utils/apiError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { toObjectId, getPagination, requireEnum } from '../../utils/validate.js';
import {
  usersCollection,
  USER_PROJECTION,
  USER_ROLES,
  ACCOUNT_STATUSES,
  SELLER_STATUSES,
  toPublicUser,
  buildProfileUpdate,
} from './model.js';

/** The signed-in user's own profile. */
export const getMyProfile = asyncHandler(async (req, res) => {
  const user = await usersCollection().findOne({ _id: req.user._id }, { projection: USER_PROJECTION });
  if (!user) throw notFound('User not found');

  sendSuccess(res, 200, toPublicUser(user));
});

/** Update the signed-in user's own profile (safe fields only). */
export const updateMyProfile = asyncHandler(async (req, res) => {
  const update = buildProfileUpdate(req.body);

  // updatedAt is always present, so anything else means nothing was sent.
  if (Object.keys(update).length === 1) {
    throw badRequest('Provide at least one of: name, image, phone, address');
  }

  const updated = await usersCollection().findOneAndUpdate(
    { _id: req.user._id },
    { $set: update },
    { returnDocument: 'after', projection: USER_PROJECTION },
  );
  if (!updated) throw notFound('User not found');

  sendSuccess(res, 200, toPublicUser(updated));
});

/** Admin: list users with search, filters and pagination. */
export const getAllUsers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};

  // Escape the search term so user input cannot inject a regular expression.
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const safeSearch = req.query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [
      { name: { $regex: safeSearch, $options: 'i' } },
      { email: { $regex: safeSearch, $options: 'i' } },
    ];
  }
  if (typeof req.query.role === 'string') {
    filter.role = requireEnum(req.query.role, 'role', USER_ROLES);
  }
  if (typeof req.query.sellerStatus === 'string') {
    filter.sellerStatus = requireEnum(req.query.sellerStatus, 'sellerStatus', SELLER_STATUSES);
  }
  if (typeof req.query.accountStatus === 'string') {
    filter.accountStatus = requireEnum(req.query.accountStatus, 'accountStatus', ACCOUNT_STATUSES);
  }

  const [users, total] = await Promise.all([
    usersCollection()
      .find(filter, { projection: USER_PROJECTION })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    usersCollection().countDocuments(filter),
  ]);

  sendPaginated(res, users.map(toPublicUser), { page, limit, total });
});

/** Admin: a single user by id. */
export const getUserById = asyncHandler(async (req, res) => {
  const user = await usersCollection().findOne(
    { _id: toObjectId(req.params.id, 'user id') },
    { projection: USER_PROJECTION },
  );
  if (!user) throw notFound('User not found');

  sendSuccess(res, 200, toPublicUser(user));
});

/**
 * Admin: change a user's role.
 * Admins cannot change their own role, which prevents an admin from
 * accidentally removing the last administrator.
 */
export const updateUserRole = asyncHandler(async (req, res) => {
  const userId = toObjectId(req.params.id, 'user id');
  const role = requireEnum(req.body.role, 'role', USER_ROLES);

  if (userId.equals(req.user._id)) {
    throw forbidden('You cannot change your own role');
  }

  const update = { role, updatedAt: new Date() };

  // Keep sellerStatus consistent with the role being assigned.
  if (role === 'seller') {
    update.sellerStatus = 'approved';
  } else if (role === 'user') {
    update.sellerStatus = 'not_applicable';
  }

  const updated = await usersCollection().findOneAndUpdate(
    { _id: userId },
    { $set: update },
    { returnDocument: 'after', projection: USER_PROJECTION },
  );
  if (!updated) throw notFound('User not found');

  sendSuccess(res, 200, toPublicUser(updated));
});

/** Admin: suspend or reactivate an account. */
export const updateUserStatus = asyncHandler(async (req, res) => {
  const userId = toObjectId(req.params.id, 'user id');
  const accountStatus = requireEnum(req.body.accountStatus, 'accountStatus', ACCOUNT_STATUSES);

  if (userId.equals(req.user._id)) {
    throw forbidden('You cannot change your own account status');
  }

  const updated = await usersCollection().findOneAndUpdate(
    { _id: userId },
    { $set: { accountStatus, updatedAt: new Date() } },
    { returnDocument: 'after', projection: USER_PROJECTION },
  );
  if (!updated) throw notFound('User not found');

  sendSuccess(res, 200, toPublicUser(updated));
});
