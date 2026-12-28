import { collections } from '../../config/db.js';
import { optionalString } from '../../utils/validate.js';

export const usersCollection = () => collections.users();

export const USER_ROLES = ['user', 'seller', 'admin'];
export const SELLER_STATUSES = ['not_applicable', 'pending', 'approved', 'rejected'];
export const ACCOUNT_STATUSES = ['active', 'suspended'];

/**
 * Fields returned to clients. Declared explicitly so that any field added to
 * the Better Auth user record later is not exposed by accident.
 */
export const USER_PROJECTION = {
  name: 1,
  email: 1,
  image: 1,
  emailVerified: 1,
  role: 1,
  sellerStatus: 1,
  accountStatus: 1,
  phone: 1,
  address: 1,
  createdAt: 1,
  updatedAt: 1,
};

/** Normalises a user document for responses, filling in defaults. */
export function toPublicUser(user) {
  if (!user) return null;
  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    image: user.image || '',
    emailVerified: Boolean(user.emailVerified),
    role: user.role || 'user',
    sellerStatus: user.sellerStatus || 'not_applicable',
    accountStatus: user.accountStatus || 'active',
    phone: user.phone || '',
    address: user.address || '',
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

/**
 * Builds a profile update from an allowlist.
 * role, sellerStatus, accountStatus, email and emailVerified are deliberately
 * absent, so a user can never escalate their own privileges through this route.
 */
export function buildProfileUpdate(body) {
  const update = {};

  if (body.name !== undefined) {
    update.name = optionalString(body.name, 'name', { min: 2, max: 80 }) || '';
  }
  if (body.image !== undefined) {
    update.image = optionalString(body.image, 'image', { max: 500 }) || '';
  }
  if (body.phone !== undefined) {
    update.phone = optionalString(body.phone, 'phone', { max: 30 }) || '';
  }
  if (body.address !== undefined) {
    update.address = optionalString(body.address, 'address', { max: 300 }) || '';
  }

  update.updatedAt = new Date();
  return update;
}
