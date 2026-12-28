import { collections } from '../../config/db.js';
import { requireString, optionalString } from '../../utils/validate.js';

export const sellerApplicationsCollection = () => collections.sellerApplications();

export const APPLICATION_STATUSES = ['pending', 'approved', 'rejected'];

/** Builds a new seller application for the signed-in user. */
export function buildSellerApplication(body, userId) {
  const now = new Date();

  return {
    userId,
    shopName: requireString(body.shopName, 'shopName', { min: 2, max: 80 }),
    description: requireString(body.description, 'description', { min: 10, max: 1000 }),
    phone: requireString(body.phone, 'phone', { min: 6, max: 30 }),
    address: requireString(body.address, 'address', { min: 5, max: 300 }),
    website: optionalString(body.website, 'website', { max: 200 }) || '',
    status: 'pending',
    adminNote: '',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}
