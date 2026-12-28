import { collections } from '../../config/db.js';
import { asyncHandler, notFound, conflict, badRequest } from '../../utils/apiError.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';
import { toObjectId, getPagination, requireEnum, optionalString } from '../../utils/validate.js';
import {
  sellerApplicationsCollection,
  buildSellerApplication,
  APPLICATION_STATUSES,
} from './model.js';

/** Submit a seller application. One pending application per user. */
export const submitApplication = asyncHandler(async (req, res) => {
  if (req.user.role === 'seller' && req.user.sellerStatus === 'approved') {
    throw conflict('You are already an approved seller');
  }

  const existingPending = await sellerApplicationsCollection().findOne({
    userId: req.user._id,
    status: 'pending',
  });
  if (existingPending) {
    throw conflict('You already have an application waiting for review');
  }

  const application = buildSellerApplication(req.body, req.user._id);
  const result = await sellerApplicationsCollection().insertOne(application);

  // Reflect the pending state on the canonical user record.
  await collections.users().updateOne(
    { _id: req.user._id },
    { $set: { sellerStatus: 'pending', updatedAt: new Date() } },
  );

  sendSuccess(res, 201, { _id: result.insertedId, ...application });
});

/** The signed-in user's own applications, newest first. */
export const getMyApplications = asyncHandler(async (req, res) => {
  const applications = await sellerApplicationsCollection()
    .find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .toArray();

  sendSuccess(res, 200, applications);
});

/** A short status summary for the signed-in user. */
export const getMyApplicationStatus = asyncHandler(async (req, res) => {
  const latest = await sellerApplicationsCollection()
    .find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .limit(1)
    .next();

  sendSuccess(res, 200, {
    hasApplied: Boolean(latest),
    applicationStatus: latest ? latest.status : null,
    adminNote: latest ? latest.adminNote : '',
    // The user record is the authority on whether seller features are unlocked.
    role: req.user.role,
    sellerStatus: req.user.sellerStatus,
    canSell: req.user.role === 'seller' && req.user.sellerStatus === 'approved',
  });
});

/** Admin: list applications, optionally filtered by status. */
export const getAllApplications = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);

  const filter = {};
  if (typeof req.query.status === 'string') {
    filter.status = requireEnum(req.query.status, 'status', APPLICATION_STATUSES);
  }

  const [applications, total] = await Promise.all([
    sellerApplicationsCollection().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray(),
    sellerApplicationsCollection().countDocuments(filter),
  ]);

  // Attach basic applicant details for the admin dashboard.
  const applicantIds = applications.map((application) => application.userId);
  const applicants = await collections
    .users()
    .find({ _id: { $in: applicantIds } }, { projection: { name: 1, email: 1, image: 1, role: 1, sellerStatus: 1 } })
    .toArray();

  const applicantById = new Map(applicants.map((applicant) => [applicant._id.toString(), applicant]));
  const withApplicant = applications.map((application) => ({
    ...application,
    applicant: applicantById.get(application.userId.toString()) || null,
  }));

  sendPaginated(res, withApplicant, { page, limit, total });
});

/** Admin: a single application. */
export const getApplicationById = asyncHandler(async (req, res) => {
  const application = await sellerApplicationsCollection().findOne({
    _id: toObjectId(req.params.id, 'application id'),
  });
  if (!application) throw notFound('Application not found');

  sendSuccess(res, 200, application);
});

/**
 * Admin: approve an application.
 * Promotes the canonical Better Auth user record to an approved seller.
 */
export const approveApplication = asyncHandler(async (req, res) => {
  const applicationId = toObjectId(req.params.id, 'application id');
  const adminNote = optionalString(req.body.adminNote, 'adminNote', { max: 500 }) || '';

  const application = await sellerApplicationsCollection().findOne({ _id: applicationId });
  if (!application) throw notFound('Application not found');
  if (application.status !== 'pending') {
    throw badRequest(`This application was already ${application.status}`);
  }

  const now = new Date();

  await sellerApplicationsCollection().updateOne(
    { _id: applicationId },
    { $set: { status: 'approved', adminNote, reviewedBy: req.user._id, reviewedAt: now, updatedAt: now } },
  );

  await collections.users().updateOne(
    { _id: application.userId },
    { $set: { role: 'seller', sellerStatus: 'approved', shopName: application.shopName, updatedAt: now } },
  );

  const updated = await sellerApplicationsCollection().findOne({ _id: applicationId });
  sendSuccess(res, 200, updated);
});

/**
 * Admin: reject an application.
 * The user keeps the 'user' role, so normal buyer functionality is untouched
 * and they may apply again later.
 */
export const rejectApplication = asyncHandler(async (req, res) => {
  const applicationId = toObjectId(req.params.id, 'application id');
  const adminNote = optionalString(req.body.adminNote, 'adminNote', { max: 500 }) || '';

  const application = await sellerApplicationsCollection().findOne({ _id: applicationId });
  if (!application) throw notFound('Application not found');
  if (application.status !== 'pending') {
    throw badRequest(`This application was already ${application.status}`);
  }

  const now = new Date();

  await sellerApplicationsCollection().updateOne(
    { _id: applicationId },
    { $set: { status: 'rejected', adminNote, reviewedBy: req.user._id, reviewedAt: now, updatedAt: now } },
  );

  await collections.users().updateOne(
    { _id: application.userId },
    { $set: { role: 'user', sellerStatus: 'rejected', updatedAt: now } },
  );

  const updated = await sellerApplicationsCollection().findOne({ _id: applicationId });
  sendSuccess(res, 200, updated);
});
