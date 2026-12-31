import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ObjectId } from 'mongodb';
import { env } from '../config/env.js';
import { collections } from '../config/db.js';
import { asyncHandler, unauthorized, forbidden } from '../utils/apiError.js';

/**
 * Better Auth publishes its public signing keys at <BETTER_AUTH_URL>/api/auth/jwks.
 * jose fetches and caches them, so the backend never needs the private key
 * or a shared secret.
 */
let jwks = null;

/**
 * Built on first use, like the Stripe client, so a missing BETTER_AUTH_URL
 * produces a clear message instead of an opaque "Invalid URL" crash while the
 * module is still loading.
 */
function getJwks() {
  if (!jwks) {
    if (!env.jwksUrl) {
      throw new Error(
        'Cannot verify logins: set BETTER_AUTH_URL (or BETTER_AUTH_JWKS_URL) to the frontend authentication URL.',
      );
    }
    jwks = createRemoteJWKSet(new URL(env.jwksUrl));
  }
  return jwks;
}

function readBearerToken(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token || null;
}

/** Verifies the token signature, expiry and (when configured) issuer/audience. */
async function verifyToken(token) {
  const options = {};
  if (env.jwtIssuer) options.issuer = env.jwtIssuer;
  if (env.jwtAudience) options.audience = env.jwtAudience;

  const { payload } = await jwtVerify(token, getJwks(), options);
  return payload;
}

/**
 * Loads the canonical user record from MongoDB.
 * Role and seller status always come from the database, never from the token
 * or the request body, so a stale or tampered token cannot grant privileges.
 */
async function loadUserFromToken(token) {
  let payload;
  try {
    payload = await verifyToken(token);
  } catch (error) {
    throw unauthorized('Invalid or expired token');
  }

  const subject = payload.sub || payload.id;
  if (!subject || !ObjectId.isValid(subject)) {
    throw unauthorized('Token does not identify a valid user');
  }

  const user = await collections.users().findOne({ _id: new ObjectId(subject) });
  if (!user) {
    throw unauthorized('The account linked to this token no longer exists');
  }

  return {
    id: user._id.toString(),
    _id: user._id,
    name: user.name,
    email: user.email,
    image: user.image,
    role: user.role || 'user',
    sellerStatus: user.sellerStatus || 'not_applicable',
    accountStatus: user.accountStatus || 'active',
  };
}

/** Rejects the request unless it carries a valid Bearer token. */
export const requireAuth = asyncHandler(async (req, res, next) => {
  const token = readBearerToken(req);
  if (!token) {
    throw unauthorized('Missing Bearer token in the Authorization header');
  }

  const user = await loadUserFromToken(token);

  if (user.accountStatus === 'suspended') {
    throw forbidden('This account has been suspended');
  }

  req.user = user;
  next();
});

/**
 * Attaches req.user when a valid token is present but still allows anonymous
 * access. Used by public endpoints that behave slightly differently when the
 * caller is signed in.
 */
export const optionalAuth = asyncHandler(async (req, res, next) => {
  const token = readBearerToken(req);
  if (!token) return next();

  try {
    const user = await loadUserFromToken(token);
    if (user.accountStatus !== 'suspended') {
      req.user = user;
    }
  } catch (error) {
    // A bad token on a public route is simply treated as anonymous.
  }
  next();
});

/** Allows only the listed roles. Use after requireAuth. */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(unauthorized());
    if (!roles.includes(req.user.role)) {
      return next(forbidden(`This action requires one of these roles: ${roles.join(', ')}`));
    }
    next();
  };
}

export const requireAdmin = requireRole('admin');

/**
 * Allows approved sellers only. Admins pass too, so they can moderate.
 * A user whose application is still pending or was rejected is blocked here.
 */
export function requireApprovedSeller(req, res, next) {
  if (!req.user) return next(unauthorized());
  if (req.user.role === 'admin') return next();

  if (req.user.role !== 'seller') {
    return next(forbidden('Only sellers can perform this action. Apply to become a seller first.'));
  }
  if (req.user.sellerStatus !== 'approved') {
    return next(forbidden(`Your seller application is "${req.user.sellerStatus}". An admin must approve it first.`));
  }
  next();
}

/** True when the caller owns the resource, or is an admin. */
export function isOwnerOrAdmin(user, ownerId) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return String(ownerId) === user.id;
}

/**
 * Purchasing is open to buyers and to approved sellers.
 *
 * The marketplace requires "My Purchases (Seller also as Buyer)", so an
 * approved seller shops on exactly the same terms as a plain buyer. A seller
 * whose application is still pending or was rejected holds no seller
 * privileges, so they are refused here as well.
 *
 * Admin accounts stay excluded: an administrator moderates the marketplace
 * rather than trading in it.
 *
 * This guard answers only "may this account buy at all". Buying one's own
 * listing is refused separately in createOrder, which is the only place the
 * listing's seller is known. Role and sellerStatus are read from req.user,
 * which requireAuth loads from the database, so neither can be supplied by
 * the client.
 */
export function requirePurchaser(req, res, next) {
  if (!req.user) return next(unauthorized());

  if (req.user.role === 'admin') {
    return next(
      forbidden('Admin accounts cannot purchase products. Please use a buyer or seller account to make a purchase.'),
    );
  }

  if (req.user.role === 'seller' && req.user.sellerStatus !== 'approved') {
    return next(
      forbidden(`Your seller application is "${req.user.sellerStatus}". An admin must approve it before you can trade on the marketplace.`),
    );
  }

  next();
}
