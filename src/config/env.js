import 'dotenv/config.js';

/**
 * Reads an environment variable, falling back to a default.
 * Empty strings are treated as "not set" so a blank line in .env
 * behaves the same as a missing line.
 */
function read(name, fallback = '') {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') return fallback;
  return value.trim();
}

/**
 * A browser never sends a trailing slash in the Origin header, and Stripe
 * rejects redirect URLs containing a double slash. Normalising here means
 * CLIENT_URL=https://example.com/ still matches, without loosening the
 * exact-match CORS check below.
 */
function normalizeUrl(value) {
  return value.trim().replace(/\/+$/, '');
}

/** True for any address that only resolves on the machine running the server. */
function isLocalUrl(value) {
  return /^(https?:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(value);
}

const nodeEnv = read('NODE_ENV', 'development');
const isProduction = nodeEnv === 'production';

// Local development convenience only. In production CLIENT_URL must be set
// explicitly: defaulting to localhost there would silently break CORS, the
// Stripe redirects and JWKS discovery all at once, with no obvious error.
const clientUrl = read('CLIENT_URL', isProduction ? '' : 'http://localhost:3000');
const betterAuthUrl = normalizeUrl(read('BETTER_AUTH_URL', clientUrl));

const allowedOrigins = clientUrl
  .split(',')
  .map(normalizeUrl)
  .filter(Boolean);

export const env = {
  port: Number(read('PORT', '5000')),
  nodeEnv,
  isProduction,

  // Database
  mongodbUri: read('MONGODB_URI'),
  dbUsername: read('DB_USERNAME'),
  dbPassword: read('DB_PASSWORD'),
  dbName: read('DB_NAME', 'bechedaw_db'),

  // Frontend. CLIENT_URL may hold several comma-separated origins.
  clientUrl,
  allowedOrigins,

  // Better Auth JWT verification
  betterAuthUrl,
  jwksUrl: normalizeUrl(read('BETTER_AUTH_JWKS_URL', betterAuthUrl ? `${betterAuthUrl}/api/auth/jwks` : '')),
  jwtIssuer: read('JWT_ISSUER'),
  jwtAudience: read('JWT_AUDIENCE'),

  // Stripe
  stripeSecretKey: read('STRIPE_SECRET_KEY'),
  currency: read('CURRENCY', 'bdt').toLowerCase(),

};

/**
 * Warns on startup about anything missing, so a misconfigured deployment is
 * obvious in the logs instead of failing later on a random request. In
 * production a missing or localhost frontend URL is fatal rather than a
 * warning, because the deployment would otherwise serve traffic with CORS,
 * payments and authentication all quietly broken.
 *
 * Only variable names are ever printed, never values.
 */
export function checkEnv() {
  const missing = [];

  if (!env.mongodbUri) {
    if (!env.dbUsername) missing.push('DB_USERNAME');
    if (!env.dbPassword) missing.push('DB_PASSWORD');
  }
  if (!env.stripeSecretKey) missing.push('STRIPE_SECRET_KEY (payments will be unavailable)');
  if (env.allowedOrigins.length === 0) {
    missing.push('CLIENT_URL (needed for CORS and Stripe redirects)');
  }
  if (!env.jwksUrl) {
    missing.push('BETTER_AUTH_URL or BETTER_AUTH_JWKS_URL (needed to verify logins)');
  }

  if (missing.length > 0) {
    console.warn('Missing environment variables:', missing.join(', '));
  }

  if (!isProduction) return;

  const problems = [];
  if (env.allowedOrigins.length === 0) problems.push('CLIENT_URL is not set');
  if (!env.jwksUrl) problems.push('BETTER_AUTH_URL is not set');

  const urlsToCheck = [
    ['CLIENT_URL', env.allowedOrigins],
    ['BETTER_AUTH_URL', [env.betterAuthUrl]],
    ['BETTER_AUTH_JWKS_URL', [env.jwksUrl]],
  ];
  for (const [name, values] of urlsToCheck) {
    if (values.some((value) => value && isLocalUrl(value))) {
      problems.push(`${name} points at a local address`);
    }
  }

  if (problems.length > 0) {
    throw new Error(
      `Invalid production configuration: ${problems.join('; ')}. ` +
        'Set these to the deployed frontend URL before serving traffic.',
    );
  }
}
