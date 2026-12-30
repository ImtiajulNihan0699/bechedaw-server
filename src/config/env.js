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

/**
 * True for a well-formed http(s) URL. A loopback address is perfectly valid:
 * the backend is deployable on its own, before any frontend exists, and a
 * localhost origin simply means no browser client is configured yet.
 *
 * This catches the mistakes that actually break things silently, such as a
 * missing scheme ("bechedaw.vercel.app"), which would never match the Origin
 * header and would make Stripe reject the redirect URL.
 */
function isValidHttpUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:';
}

const nodeEnv = read('NODE_ENV', 'development');
const isProduction = nodeEnv === 'production';

// Development falls back to the usual Next.js origin. Production must name the
// frontend origin explicitly, but any valid http(s) URL will do - including a
// localhost one, so the backend can be deployed and smoke-tested on its own.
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
 * production a missing or malformed frontend URL is fatal rather than a
 * warning, because the deployment would otherwise serve traffic with CORS,
 * payments and authentication all quietly broken. A localhost URL is valid
 * everywhere: the backend is deployable before any frontend exists.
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

  const problems = [];
  if (env.allowedOrigins.length === 0) problems.push('CLIENT_URL is not set');
  if (!env.jwksUrl) problems.push('BETTER_AUTH_URL is not set');

  // Format only. A localhost URL is accepted in every environment.
  const urlsToCheck = [
    ['CLIENT_URL', env.allowedOrigins],
    ['BETTER_AUTH_URL', [env.betterAuthUrl]],
    ['BETTER_AUTH_JWKS_URL', [env.jwksUrl]],
  ];
  for (const [name, values] of urlsToCheck) {
    if (values.some((value) => value && !isValidHttpUrl(value))) {
      problems.push(`${name} is not a valid http(s) URL`);
    }
  }

  if (problems.length === 0) return;

  // Development keeps going on a warning; a deployment that would serve
  // traffic with broken CORS, redirects or login verification does not.
  if (!isProduction) {
    console.warn('Frontend URL configuration problem:', problems.join('; '));
    return;
  }

  throw new Error(
    `Invalid production configuration: ${problems.join('; ')}. ` +
      'Set CLIENT_URL to the frontend origin, for example http://localhost:3000 ' +
      'while no frontend is deployed yet.',
  );
}
